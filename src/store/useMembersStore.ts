import { create } from "zustand";
import { parseRegisteredMembers, type RegisteredMember } from "@/lib/members";
import {
  apiErrorMessage,
  readResponseJson,
  requestErrorMessage,
} from "@/lib/request-errors";

type MembersState = {
  members: RegisteredMember[];
  membersCount: number;
  membersError: string | null;
  membersLoaded: boolean;
  membersLoading: boolean;
  loadMembers: (force?: boolean) => Promise<void>;
};

let activeLoad: Promise<void> | null = null;

export const useMembersStore = create<MembersState>((set, get) => ({
  members: [],
  membersCount: 0,
  membersError: null,
  membersLoaded: false,
  membersLoading: false,

  loadMembers: async (force = false) => {
    if (!force && get().membersLoaded) {
      return;
    }
    if (activeLoad) {
      return activeLoad;
    }

    const load = async () => {
      set({ membersError: null, membersLoading: true });
      try {
        const response = await fetch("/api/members", {
          cache: "no-store",
        });
        const data = await readResponseJson(response);
        if (!response.ok) {
          throw new Error(apiErrorMessage(data, "Failed to load members."));
        }

        const { count, members } = parseRegisteredMembers(data);
        set({ members, membersCount: count, membersLoaded: true });
      } catch (error) {
        set({
          membersError: requestErrorMessage(
            error,
            "Failed to load members. Please try again.",
          ),
          membersLoaded: false,
        });
      } finally {
        set({ membersLoading: false });
      }
    };

    activeLoad = load();
    try {
      await activeLoad;
    } finally {
      activeLoad = null;
    }
  },
}));
