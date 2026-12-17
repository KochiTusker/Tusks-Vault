import { useState } from "react";
import { readJson, sendJson } from "../lib/api";
import { PROVIDER_LABEL, type KeyTier, type LlmProvider, type StoredKey, type TestResult } from "../types/keys";

// Key vault state and handlers: the stored keys, the active one, the inline
// add-key form and per-key test results. `onKeysChanged` runs after a key is
// added or deleted so the caller can refresh whatever depends on the key set.
// No effects: App's mount effect calls fetchKeys.

export function useKeyVault(onKeysChanged: () => Promise<void>) {
  const [keys, setKeys] = useState<StoredKey[]>([]);
  const [activeKey, setActiveKey] = useState<StoredKey | null>(null);
  // Per-slot inline add-key form (KeyVaultPanel). Slot keys look like
  // `gemini:paid`, `anthropic:n/a` — each provider sub-section has its own
  // expand-to-add form rather than one global modal.
  const [addKeyFor, setAddKeyFor] = useState<string | null>(null);
  const [newKeyProvider, setNewKeyProvider] = useState<LlmProvider>("gemini");
  const [newKeyLabel, setNewKeyLabel] = useState("");
  const [newKeyTier, setNewKeyTier] = useState<KeyTier>("free");
  const [newKeyValue, setNewKeyValue] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [keyTestResults, setKeyTestResults] = useState<Record<string, TestResult>>({});

  const fetchKeys = async () => {
    try {
      const data = await readJson("/api/keys");
      setKeys(data.keys || []);
      setActiveKey(data.active || null);
    } catch (err) {
      console.error("Failed to fetch keys", err);
    }
  };

  const submitNewKey = async () => {
    if (!newKeyValue.trim()) return;
    setSavingKey(true);
    try {
      const res = await sendJson("/api/keys", "POST", {
          provider: newKeyProvider,
          label: newKeyLabel || `${PROVIDER_LABEL[newKeyProvider]} key`,
          // Gemini is the only provider whose free and paid projects bill
          // separately, so it is the only one carrying a tier.
          tier: newKeyProvider === "gemini" ? newKeyTier : "n/a",
          key: newKeyValue,
        });
      if (res.ok) {
        setNewKeyLabel("");
        setNewKeyValue("");
        setAddKeyFor(null);
        await fetchKeys();
        await onKeysChanged();
      }
    } catch (err) {
      console.error("Failed to add key", err);
    } finally {
      setSavingKey(false);
    }
  };

  const deleteStoredKey = async (id: string) => {
    try {
      await fetch(`/api/keys/${id}`, { method: "DELETE" });
      await fetchKeys();
      await onKeysChanged();
    } catch (err) {
      console.error("Failed to delete key", err);
    }
  };

  const testKey = async (id: string) => {
    setKeyTestResults(prev => ({ ...prev, [id]: { status: "pending" } }));
    try {
      const res = await fetch(`/api/keys/${id}/test`, { method: "POST" });
      const data = await res.json();
      if (data.ok) {
        setKeyTestResults(prev => ({ ...prev, [id]: { status: "ok", modelCount: data.modelCount } }));
      } else {
        setKeyTestResults(prev => ({ ...prev, [id]: { status: "fail", error: data.error || "Unknown error" } }));
      }
    } catch (err) {
      setKeyTestResults(prev => ({ ...prev, [id]: { status: "fail", error: (err as Error).message } }));
    }
  };

  return {
    keys, activeKey, addKeyFor, setAddKeyFor, newKeyProvider, setNewKeyProvider,
    newKeyLabel, setNewKeyLabel, newKeyTier, setNewKeyTier, newKeyValue, setNewKeyValue,
    savingKey, keyTestResults, fetchKeys, submitNewKey, deleteStoredKey, testKey,
  };
}
