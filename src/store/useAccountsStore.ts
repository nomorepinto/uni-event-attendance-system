import { create } from "zustand";
import {
  apiErrorMessage,
  readResponseJson,
  requestErrorMessage,
} from "@/lib/request-errors";

export type AccountAdmin = {
  email: string;
  organizationId: string | null;
  organizationLabel: string | null;
};

export type AccountSuperAdmin = {
  email: string;
};

type AccountsState = {
  admins: AccountAdmin[];
  superAdmins: AccountSuperAdmin[];
  accountsError: string | null;
  accountsLoaded: boolean;
  accountsLoading: boolean;
  loadAccounts: (force?: boolean) => Promise<void>;
};

let activeLoad: Promise<void> | null = null;

export const useAccountsStore = create<AccountsState>((set, get) => ({
  admins: [],
  superAdmins: [],
  accountsError: null,
  accountsLoaded: false,
  accountsLoading: false,

  loadAccounts: async (force = false) => {
    if (!force && get().accountsLoaded) {
      return;
    }
    if (activeLoad) {
      return activeLoad;
    }

    const load = async () => {
      set({ accountsError: null, accountsLoading: true });
      try {
        const response = await fetch("/api/accounts", { cache: "no-store" });
        const data = await readResponseJson(response);
        if (!response.ok) {
          throw new Error(
            apiErrorMessage(data, "Failed to load admin accounts."),
          );
        }

        const record = (data ?? {}) as {
          admins?: AccountAdmin[];
          superAdmins?: AccountSuperAdmin[];
        };
        set({
          admins: Array.isArray(record.admins) ? record.admins : [],
          superAdmins: Array.isArray(record.superAdmins)
            ? record.superAdmins
            : [],
          accountsLoaded: true,
        });
      } catch (error) {
        set({
          accountsError: requestErrorMessage(
            error,
            "Could not reach the server. Please try again.",
          ),
          accountsLoaded: false,
        });
      } finally {
        set({ accountsLoading: false });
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
