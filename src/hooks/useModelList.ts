import { useState } from "react";
import { readJson, sendJson } from "../lib/api";
import type { AvailableModel } from "../components/panels/ActiveProviderPanel";

// Model list and probe state for the active connection. The list is free to
// fetch; the probe spends a token per model. No effects: App's mount effect
// calls fetchAvailableModels.

export function useModelList() {
  const [availableModels, setAvailableModels] = useState<AvailableModel[]>([]);
  // Probe state. Deliberately separate from the model list: the list is free
  // to fetch, the probe spends a token per model, so it never runs implicitly.
  const [probeSlot, setProbeSlot] = useState<string | null>(null);
  const [probedAt, setProbedAt] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsReason, setModelsReason] = useState<string | null>(null);

  const fetchAvailableModels = async () => {
    setModelsLoading(true);
    try {
      const data = await readJson("/api/models");
      if (data.available) {
        setAvailableModels(data.models || []);
        setModelsReason(null);
        setProbeSlot(data.probeSlot ?? null);
        setProbedAt(data.probedAt ?? null);
      } else {
        setAvailableModels([]);
        setModelsReason(data.reason || null);
        setProbeSlot(null);
        setProbedAt(null);
      }
    } catch (err) {
      console.error("Failed to fetch model list", err);
      setAvailableModels([]);
      setModelsReason("Could not reach the model list endpoint.");
    } finally {
      setModelsLoading(false);
    }
  };

  // One real call per model, so the user asks for it explicitly. Refetching
  // the list afterwards is what carries the verdicts back into the dropdown.
  const probeModels = async () => {
    if (!probeSlot) return;
    setProbing(true);
    try {
      const res = await sendJson("/api/models/probe", "POST", { slot: probeSlot });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setModelsReason(data.error ?? "The test could not be run.");
        return;
      }
      await fetchAvailableModels();
    } catch (err) {
      console.error("Model probe failed", err);
    } finally {
      setProbing(false);
    }
  };

  return {
    availableModels, probeSlot, probedAt, probing, modelsLoading, modelsReason,
    fetchAvailableModels, probeModels,
  };
}
