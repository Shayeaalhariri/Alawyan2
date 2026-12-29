import type { AssistantMessage, AssistantSlotState } from './types';

const SESSION_KEY_PREFIX = 'alawyan_ast_session_v1:';
const MAX_STORED_MESSAGES = 40;

export interface StoredAssistantSession {
  messages: AssistantMessage[];
  slots: AssistantSlotState;
  updatedAt: string;
}

function buildKey(ownerUid: string | null | undefined, role: string): string {
  const safeUid = (ownerUid || 'guest').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  const safeRole = role.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
  return `${SESSION_KEY_PREFIX}${safeUid}:${safeRole}`;
}

function getStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Loads the current tab session conversation scoped strictly to (ownerUid, role).
 * Uses sessionStorage only (never localStorage) so history ends with the session
 * and never leaks across different user accounts.
 */
export function loadUserAssistantSession(
  ownerUid: string | null | undefined,
  role: string
): StoredAssistantSession | null {
  const store = getStorage();
  if (!store) return null;
  try {
    const raw = store.getItem(buildKey(ownerUid, role));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredAssistantSession>;
    if (!Array.isArray(parsed.messages) || parsed.messages.length === 0) return null;
    return {
      messages: parsed.messages.slice(-MAX_STORED_MESSAGES),
      slots: parsed.slots && typeof parsed.slots === 'object' ? parsed.slots : {},
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

/**
 * Persists text conversation history for the current session only.
 * Audio streams and credentials are never stored.
 */
export function saveUserAssistantSession(
  ownerUid: string | null | undefined,
  role: string,
  messages: AssistantMessage[],
  slots: AssistantSlotState
): void {
  const store = getStorage();
  if (!store) return;
  try {
    const payload: StoredAssistantSession = {
      messages: messages.slice(-MAX_STORED_MESSAGES),
      slots,
      updatedAt: new Date().toISOString(),
    };
    store.setItem(buildKey(ownerUid, role), JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode restrictions gracefully
  }
}

/**
 * Deletes the conversation history for the specified user scope immediately.
 */
export function clearUserAssistantSession(
  ownerUid: string | null | undefined,
  role: string
): void {
  const store = getStorage();
  if (!store) return;
  try {
    store.removeItem(buildKey(ownerUid, role));
  } catch {
    // ignore
  }
}

/**
 * Removes any leftover assistant session keys belonging to other users on sign-out or account switch.
 */
export function purgeOtherUserAssistantSessions(
  activeOwnerUid: string | null | undefined,
  activeRole: string
): void {
  const store = getStorage();
  if (!store) return;
  try {
    const keepKey = buildKey(activeOwnerUid, activeRole);
    const toDelete: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const k = store.key(i);
      if (k && k.startsWith(SESSION_KEY_PREFIX) && k !== keepKey) {
        toDelete.push(k);
      }
    }
    for (const k of toDelete) {
      store.removeItem(k);
    }
  } catch {
    // ignore
  }
}
