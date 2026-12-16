"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { Html5Qrcode } from "html5-qrcode";
import QrScanner from "qr-scanner";
import { AsyncLoadingOverlay } from "@/components/AsyncLoadingOverlay";
import {
  memberFromDynamoItem,
  useAttendanceStore,
} from "@/store/useAttendanceStore";
import { useEventsStore } from "@/store/useEventsStore";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  apiErrorMessage,
  readResponseJson,
  requestErrorMessage,
} from "@/lib/request-errors";

type PersistResult = {
  error: string | null;
  /** The attendee row already existed and its organization was refreshed. */
  organizationUpdated: boolean;
};

async function persistCheckIn(
  body: Record<string, unknown>,
  fallbackMessage: string,
  acceptConflict = false,
): Promise<PersistResult> {
  try {
    const response = await fetch("/api/checkin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.ok) {
      const data = await readResponseJson(response);
      const updated =
        typeof data === "object" &&
        data !== null &&
        (data as { organizationUpdated?: unknown }).organizationUpdated ===
          true;
      return { error: null, organizationUpdated: updated };
    }
    if (acceptConflict && response.status === 409) {
      return { error: null, organizationUpdated: false };
    }

    const data = await readResponseJson(response);
    return {
      error: apiErrorMessage(data, fallbackMessage),
      organizationUpdated: false,
    };
  } catch (error) {
    console.error("Check-in persist error:", error);
    return {
      error: requestErrorMessage(error, fallbackMessage),
      organizationUpdated: false,
    };
  }
}

// getUserMedia (used by html5-qrcode) is only exposed in a secure context:
// https:// or http://localhost. A phone reaching the dev server over a LAN IP
// on plain http:// is NOT secure, so the camera silently fails. Detect that up
// front and report the real cause instead of a generic "access denied".
function cameraAvailabilityMessage(): string | null {
  if (typeof window === "undefined") return null;

  const hasMediaDevices =
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === "function";

  if (!window.isSecureContext) {
    return "Camera needs a secure connection. Open this page over https:// (run `npm run dev:https`) or via a tunnel — plain http on a phone browser is blocked.";
  }

  if (!hasMediaDevices) {
    return "This browser does not expose camera access.";
  }

  return null;
}

function cameraErrorMessage(error: unknown): string {
  const name =
    typeof error === "object" && error !== null && "name" in error
      ? (error as { name?: string }).name
      : undefined;

  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera permission was denied. Allow camera access for this site and try again.";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "No camera was found on this device.";
    case "NotReadableError":
    case "TrackStartError":
      return "The camera is already in use by another app. Close it and try again.";
    default:
      return "Camera access denied or unavailable.";
  }
}

export function QRScanner() {
  const [scannerActive, setScannerActive] = useState(false);
  const [scannerMode, setScannerMode] = useState<"camera" | "file">("camera");
  const [loading, setLoading] = useState(false);
  const [isFrozen, setIsFrozen] = useState(false);
  const html5QrcodeRef = useRef<Html5Qrcode | null>(null);
  const isProcessingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const { setCurrentMember, addAttendanceRecord, updateLeftAt, syncOrganizationsFromRescan, setScanStatus, setAlert } = useAttendanceStore();
  const alertMessage = useAttendanceStore((state) => state.alertMessage);
  const selectedEventPK = useEventsStore((state) => state.selectedEventPK);
  const canScan = Boolean(selectedEventPK);

  const processScannedUsername = useCallback(
    async (scannedText: string) => {
      console.log("Scanned text from QR:", scannedText);
      // The QR payload is the attendee's Cognito username (their email), which
      // is also what the MEMBER# key and /api/checkin's member_id expect.
      const scannedUsername = scannedText.trim();
      if (!scannedUsername) return;

      if (!useEventsStore.getState().selectedEventPK) {
        setScanStatus("error");
        setAlert("error", "Select an event before scanning");
        return;
      }

      if (isProcessingRef.current) return;
      isProcessingRef.current = true;

      // freeze camera frame on capture
      try {
        if (html5QrcodeRef.current && html5QrcodeRef.current.isScanning) {
          html5QrcodeRef.current.pause(true);
          setIsFrozen(true);
        }
      } catch {
        // ignore
      }

      setLoading(true);
      setScanStatus("loading");
      setAlert(null, null);

      try {
        const response = await fetch(
          `/api/member?member_id=${encodeURIComponent(scannedUsername)}`,
        );
        const data = await readResponseJson(response);
        const dataRecord =
          typeof data === "object" && data !== null ? data : null;

        if (
          response.ok &&
          dataRecord &&
          "valid" in dataRecord &&
          dataRecord.valid === true &&
          "member" in dataRecord &&
          dataRecord.member &&
          typeof dataRecord.member === "object"
        ) {
          const member = memberFromDynamoItem(
            dataRecord.member as Record<string, unknown>,
            scannedUsername,
          );
          setCurrentMember(member);

          const scanMode = useAttendanceStore.getState().scanTimestampMode;
          const eventPK = useEventsStore.getState().selectedEventPK;
          const memberSK = member.SK || member.PK;
          const existingRecord = useAttendanceStore
            .getState()
            .attendanceHistory.find(
              (item) => item.PK === eventPK && item.SK === memberSK,
            );

          if (scanMode === "leftAt") {
            if (!existingRecord) {
              setScanStatus("error");
              setAlert(
                "error",
                `${member.full_name || "Member"} is not checked in to this event`,
              );
              return;
            }

            const record = updateLeftAt(member);
            if (!record) {
              setScanStatus("error");
              setAlert("error", "Select an event before scanning");
              return;
            }

            setScanStatus("success");
            setAlert(
              "success",
              `Left at ${record.leftAt}: ${member.full_name || "Member Found"}`,
            );
            const rawEventId = record.PK.replace(/^EVENT#/, "");
            const rawMemberId = (record.SK || member.PK).replace(/^MEMBER#/, "");
            const { error: persistError } = await persistCheckIn(
              {
                eventId: rawEventId,
                member_id: rawMemberId,
                mode: "leave",
                leftAt: record.leftAt,
              },
              "Could not save the leave time. Please scan again.",
            );
            if (persistError) {
              setScanStatus("error");
              setAlert("error", persistError);
            }
            return;
          }

          // No local early-out for an existing row: the member may have
          // changed organizations since the first scan, and the server
          // refreshes the attendee's organization on such a rescan.
          const record = addAttendanceRecord(member);
          if (!record) {
            setScanStatus("error");
            setAlert("error", "Select an event before scanning");
          } else {
            const rawEventId = record.PK.replace(/^EVENT#/, "");
            const rawMemberId = (record.SK || member.PK).replace(/^MEMBER#/, "");
            const { error: persistError, organizationUpdated } =
              await persistCheckIn(
                {
                  eventId: rawEventId,
                  member_id: rawMemberId,
                  scannedAt: record.scannedAt,
                  timestamp: record.timestamp,
                },
                "Could not save the check-in. Please scan again.",
                true,
              );
            if (persistError) {
              setScanStatus("error");
              setAlert("error", persistError);
            } else if (organizationUpdated) {
              syncOrganizationsFromRescan(member);
              setScanStatus("success");
              setAlert(
                "success",
                `Organization updated for ${member.full_name || "Member"} — still checked in from ${record.scannedAt}`,
              );
            } else if (record.member_organization !== member.current_organization) {
              // The server kept the row as-is (e.g. it was already synced or
              // the row only exists locally); refresh the table either way.
              syncOrganizationsFromRescan(member);
              setScanStatus("success");
              setAlert(
                "info",
                `Already checked in: ${member.full_name || "Member Found"}`,
              );
            } else {
              setScanStatus("success");
              setAlert(
                "success",
                `Checked in: ${member.full_name || "Member Found"}`,
              );
            }
          }
        } else {
          setCurrentMember(null);
          setScanStatus("error");
          setAlert(
            "error",
            apiErrorMessage(data, "Student not found in registry"),
          );
        }
      } catch (error) {
        console.error("Scan API Request Error:", error);
        setCurrentMember(null);
        setScanStatus("error");
        setAlert(
          "error",
          requestErrorMessage(
            error,
            "Could not look up the student. Please try again.",
          ),
        );
      } finally {
        setLoading(false);
        // keep frame frozen briefly to view result, then resume live scanning
        setTimeout(() => {
          try {
            if (html5QrcodeRef.current && html5QrcodeRef.current.getState() === 3) {
              html5QrcodeRef.current.resume();
            }
          } catch {
            // ignore
          }
          setIsFrozen(false);
          isProcessingRef.current = false;
        }, 1500);
      }
    },
    [setCurrentMember, addAttendanceRecord, updateLeftAt, syncOrganizationsFromRescan, setScanStatus, setAlert]
  );

  const startCamera = async () => {
    if (!useEventsStore.getState().selectedEventPK) {
      setScanStatus("error");
      setAlert("error", "Select an event before scanning");
      return;
    }

    const unavailable = cameraAvailabilityMessage();
    if (unavailable) {
      setScanStatus("error");
      setAlert("error", unavailable);
      return;
    }

    try {
      await stopCamera();
      await new Promise((r) => setTimeout(r, 100));

      const readerEl = document.getElementById("reader");
      if (!readerEl) {
        setAlert("error", "Scanner container not found.");
        return;
      }
      readerEl.innerHTML = "";

      const html5Qrcode = new Html5Qrcode("reader", {
        experimentalFeatures: {
          useBarCodeDetectorIfSupported: true,
        },
        verbose: false,
      });
      html5QrcodeRef.current = html5Qrcode;

      await html5Qrcode.start(
        { facingMode: "environment" },
        {
          fps: 25,
          qrbox: (viewfinderWidth, viewfinderHeight) => {
            const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
            const qrboxSize = Math.floor(minEdge * 0.88);
            return { width: qrboxSize, height: qrboxSize };
          },
        },
        (decodedText) => {
          processScannedUsername(decodedText);
        },
        () => {}
      );
      setScannerActive(true);
      setIsFrozen(false);
    } catch (err) {
      console.error("Camera access error:", err);
      setAlert("error", cameraErrorMessage(err));
      setScannerActive(false);
    }
  };

  const stopCamera = async () => {
    try {
      if (html5QrcodeRef.current) {
        if (html5QrcodeRef.current.isScanning) {
          await html5QrcodeRef.current.stop();
        }
        html5QrcodeRef.current.clear();
        html5QrcodeRef.current = null;
      }
    } catch (e) {
      console.error("Error stopping camera:", e);
    }
    setScannerActive(false);
    setIsFrozen(false);
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    if (!useEventsStore.getState().selectedEventPK) {
      setScanStatus("error");
      setAlert("error", "Select an event before scanning");
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      return;
    }

    const file = event.target.files?.[0];
    if (!file) return;

    setLoading(true);
    setScanStatus("loading");
    setAlert(null, null);

    try {
      const result = await QrScanner.scanImage(file, {
        returnDetailedScanResult: true,
        alsoTryWithoutScanRegion: true,
      });

      if (result && result.data) {
        await processScannedUsername(result.data);
      } else {
        throw new Error("No QR detected");
      }
    } catch (err) {
      console.error("Failed to decode QR image file:", err);
      setScanStatus("error");
      setAlert("error", "Could not read QR code from image.");
    } finally {
      setLoading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const resetScanner = () => {
    try {
      if (html5QrcodeRef.current && html5QrcodeRef.current.getState() === 3) {
        html5QrcodeRef.current.resume();
      }
    } catch {
      // ignore
    }
    setIsFrozen(false);
    isProcessingRef.current = false;
  };

  useEffect(() => {
    if (!canScan && scannerActive) {
      void stopCamera();
    }
  }, [canScan, scannerActive]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  return (
    <Card
      aria-busy={loading}
      className="relative flex flex-col justify-between"
    >
      {loading ? <AsyncLoadingOverlay label="Processing QR code..." /> : null}
      <div>
        <CardHeader className="pb-4 border-b">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-sm font-semibold">Scan QR Code</CardTitle>
              <CardDescription className="text-xs">Camera stream or file upload</CardDescription>
            </div>
            <div className="flex gap-1">
              <Button
                variant={scannerMode === "camera" ? "default" : "ghost"}
                size="xs"
                disabled={!canScan || loading}
                onClick={() => {
                  stopCamera();
                  setScannerMode("camera");
                }}
              >
                Camera
              </Button>
              <Button
                variant={scannerMode === "file" ? "default" : "ghost"}
                size="xs"
                disabled={!canScan || loading}
                onClick={() => {
                  stopCamera();
                  setScannerMode("file");
                }}
              >
                Upload File
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-4 pt-4">
          {alertMessage ? (
            <Alert variant={alertMessage.type}>
              <AlertDescription>{alertMessage.message}</AlertDescription>
            </Alert>
          ) : null}
          {/* camera box */}
          <div className="relative">
            <div
              id="reader"
              className="w-full max-w-full overflow-hidden rounded-md bg-neutral-950"
              style={{
                minHeight: scannerMode === "camera" ? "250px" : "0px",
                display: scannerMode === "camera" ? "block" : "none",
              }}
            />
            {scannerMode === "camera" && scannerActive && isFrozen && (
              <div className="absolute top-2 right-2 z-10 bg-black/75 text-white text-[10px] font-mono px-2 py-0.5 rounded backdrop-blur-xs">
                Captured ✓
              </div>
            )}
          </div>

          {/* camera off placeholder */}
          {scannerMode === "camera" && !scannerActive && (
            <div className="py-14 text-center bg-muted/40 border border-dashed rounded-md text-muted-foreground text-xs">
              {canScan ? (
                <>
                  <p>Camera is currently inactive</p>
                  <p className="text-[11px] text-muted-foreground/70 mt-1">
                    Click &apos;Start Camera&apos; to begin scanning
                  </p>
                </>
              ) : (
                <>
                  <p>Select an event to start scanning</p>
                  <p className="text-[11px] text-muted-foreground/70 mt-1">
                    Camera scanning is disabled until an active event is chosen
                  </p>
                </>
              )}
            </div>
          )}

          {scannerMode === "file" && (
            <div className="flex flex-col items-center justify-center py-10 px-4 bg-muted/20 text-center border border-dashed rounded-md">
              <span className="text-sm font-medium text-foreground mb-4">
                {!canScan
                  ? "Select an event to upload a QR code"
                  : loading
                    ? "Reading image..."
                    : "Select your QR code image"}
              </span>
              <Button
                disabled={!canScan || loading}
                variant="secondary"
                onClick={() => fileInputRef.current?.click()}
              >
                Choose File
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                disabled={!canScan || loading}
                onChange={handleFileUpload}
                className="hidden"
              />
            </div>
          )}
        </CardContent>
      </div>

      <CardFooter className="pt-0 flex gap-2">
        {scannerMode === "camera" ? (
          <>
            <Button
              className="flex-1"
              size="sm"
              variant={scannerActive ? "destructive" : "default"}
              onClick={scannerActive ? stopCamera : startCamera}
              disabled={loading || (!scannerActive && !canScan)}
            >
              {loading ? "Verifying..." : scannerActive ? "Stop Camera" : "Start Camera"}
            </Button>
            {scannerActive && (
              <Button
                disabled={loading}
                variant="outline"
                size="sm"
                onClick={resetScanner}
              >
                Resume
              </Button>
            )}
          </>
        ) : (
          <Button
            variant="outline"
            size="sm"
            className="w-full"
            disabled={!canScan || loading}
            onClick={() => {
              if (!canScan) {
                return;
              }
              resetScanner();
              if (fileInputRef.current) {
                fileInputRef.current.value = "";
                fileInputRef.current.click();
              }
            }}
          >
            Upload Another File
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
