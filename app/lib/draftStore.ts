import { type GatewayResponse, isGatewayResponse } from "./gatewayErrors";

export interface PlaygroundDraft {
  prompt: string;
  useCache: boolean;
  enableMcpTools: boolean;
  simulateOutage: boolean;
  updatedAt: number | null;
}

export const DEFAULT_PROMPT =
  "Can you check why our latest GitHub Actions CI run failed on commit a1b2c3d in repo irvallen/gateway?";

export const DEFAULT_DRAFT: PlaygroundDraft = {
  prompt: DEFAULT_PROMPT,
  useCache: true,
  enableMcpTools: true,
  simulateOutage: false,
  updatedAt: null,
};

const DRAFT_STORAGE_KEY = "smg:playground-draft:v1";
const RESPONSE_STORAGE_KEY = "smg:last-response:v1";

type Listener = () => void;

const draftListeners = new Set<Listener>();
const responseListeners = new Set<Listener>();

let cachedDraft: PlaygroundDraft | null = null;
let cachedResponse: GatewayResponse | null | undefined = undefined;
let storageListenersAttached = false;

function readDraftFromStorage(): PlaygroundDraft {
  if (typeof window === "undefined") return DEFAULT_DRAFT;
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return DEFAULT_DRAFT;
    const parsed = JSON.parse(raw) as Partial<PlaygroundDraft> | null;
    if (!parsed || typeof parsed !== "object") return DEFAULT_DRAFT;

    return {
      prompt:
        typeof parsed.prompt === "string"
          ? parsed.prompt
          : DEFAULT_DRAFT.prompt,
      useCache:
        typeof parsed.useCache === "boolean"
          ? parsed.useCache
          : DEFAULT_DRAFT.useCache,
      enableMcpTools:
        typeof parsed.enableMcpTools === "boolean"
          ? parsed.enableMcpTools
          : DEFAULT_DRAFT.enableMcpTools,
      simulateOutage:
        typeof parsed.simulateOutage === "boolean"
          ? parsed.simulateOutage
          : DEFAULT_DRAFT.simulateOutage,
      updatedAt:
        typeof parsed.updatedAt === "number" ? parsed.updatedAt : null,
    };
  } catch {
    return DEFAULT_DRAFT;
  }
}

function readResponseFromStorage(): GatewayResponse | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(RESPONSE_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isGatewayResponse(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function ensureStorageSyncListener(): void {
  if (typeof window === "undefined" || storageListenersAttached) return;
  storageListenersAttached = true;

  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === DRAFT_STORAGE_KEY) {
      cachedDraft = readDraftFromStorage();
      draftListeners.forEach((listener) => listener());
    }
    if (event.key === null || event.key === RESPONSE_STORAGE_KEY) {
      cachedResponse = readResponseFromStorage();
      responseListeners.forEach((listener) => listener());
    }
  });
}

export function getDraftServerSnapshot(): PlaygroundDraft {
  return DEFAULT_DRAFT;
}

export function getDraftSnapshot(): PlaygroundDraft {
  if (typeof window === "undefined") return DEFAULT_DRAFT;
  if (cachedDraft === null) {
    cachedDraft = readDraftFromStorage();
  }
  return cachedDraft;
}

export function subscribeDraft(listener: Listener): () => void {
  ensureStorageSyncListener();
  draftListeners.add(listener);
  return () => {
    draftListeners.delete(listener);
  };
}

export function updateDraft(
  patch: Partial<Omit<PlaygroundDraft, "updatedAt">>
): boolean {
  const current = getDraftSnapshot();
  const next: PlaygroundDraft = {
    ...current,
    ...patch,
    updatedAt: Date.now(),
  };
  cachedDraft = next;

  let persisted = false;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(next));
      persisted = true;
    } catch {
      persisted = false;
    }
  }

  draftListeners.forEach((listener) => listener());
  return persisted;
}

export function resetDraft(): void {
  cachedDraft = DEFAULT_DRAFT;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      // Ignore storage errors in restricted environments
    }
  }
  draftListeners.forEach((listener) => listener());
}

export function isDraftModified(draft: PlaygroundDraft): boolean {
  return (
    draft.prompt !== DEFAULT_DRAFT.prompt ||
    draft.useCache !== DEFAULT_DRAFT.useCache ||
    draft.enableMcpTools !== DEFAULT_DRAFT.enableMcpTools ||
    draft.simulateOutage !== DEFAULT_DRAFT.simulateOutage
  );
}

export function getLastResponseServerSnapshot(): GatewayResponse | null {
  return null;
}

export function getLastResponseSnapshot(): GatewayResponse | null {
  if (typeof window === "undefined") return null;
  if (cachedResponse === undefined) {
    cachedResponse = readResponseFromStorage();
  }
  return cachedResponse;
}

export function subscribeLastResponse(listener: Listener): () => void {
  ensureStorageSyncListener();
  responseListeners.add(listener);
  return () => {
    responseListeners.delete(listener);
  };
}

export function saveLastResponse(resp: GatewayResponse | null): void {
  cachedResponse = resp;
  if (typeof window !== "undefined") {
    try {
      if (resp === null) {
        window.sessionStorage.removeItem(RESPONSE_STORAGE_KEY);
      } else {
        window.sessionStorage.setItem(
          RESPONSE_STORAGE_KEY,
          JSON.stringify(resp)
        );
      }
    } catch {
      // Ignore quota/private-mode storage errors
    }
  }
  responseListeners.forEach((listener) => listener());
}
