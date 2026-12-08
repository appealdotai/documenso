import { useCallback, useRef, useState } from 'react';

export const EDITOR_MAX_HISTORY_SIZE = 50;

/** Layering direction for stacking order. Higher order/zIndex paints on top. */
export type LayerDirection = 'front' | 'back' | 'forward' | 'backward';

/**
 * Pure stacking-order move. The selected block keeps its relative order;
 * single-step moves swap with the non-moving neighbour only.
 */
export const reorderByDirection = <T extends { formId: string }>(
  items: T[],
  formIds: string[],
  direction: LayerDirection,
): T[] | null => {
  const selected = new Set(formIds);
  const moving = items.filter((item) => selected.has(item.formId));

  if (moving.length === 0) {
    return null;
  }

  if (direction === 'front' || direction === 'back') {
    const rest = items.filter((item) => !selected.has(item.formId));
    return direction === 'front' ? [...rest, ...moving] : [...moving, ...rest];
  }

  const next = [...items];
  const indices = moving.map((item) => next.findIndex((candidate) => candidate.formId === item.formId));
  const ordered = direction === 'forward' ? [...indices].sort((a, b) => b - a) : [...indices].sort((a, b) => a - b);

  for (const index of ordered) {
    const neighbour = direction === 'forward' ? index + 1 : index - 1;

    if (neighbour < 0 || neighbour >= next.length || selected.has(next[neighbour].formId)) {
      continue;
    }

    [next[index], next[neighbour]] = [next[neighbour], next[index]];
  }

  return next;
};

type UseEditorHistoryOptions<T> = {
  getItems: () => T[];
  replaceItems: (items: T[]) => void;
  serializeItems: (items: T[]) => string;
  onRestore: (getItems: () => T[]) => void;
  onRecord?: () => void;
};

export const useEditorHistory = <T>({
  getItems,
  replaceItems,
  serializeItems,
  onRestore,
  onRecord,
}: UseEditorHistoryOptions<T>) => {
  const historyPastRef = useRef<T[][]>([]);
  const historyFutureRef = useRef<T[][]>([]);
  const lastSnapshotRef = useRef<T[] | null>(null);
  const savedSerializedRef = useRef<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [restoreVersion, setRestoreVersion] = useState(0);
  const [, setHistoryVersion] = useState(0);

  const bumpHistory = useCallback(() => {
    setHistoryVersion((version) => version + 1);
  }, []);

  if (lastSnapshotRef.current === null) {
    const initialItems = structuredClone(getItems());

    lastSnapshotRef.current = initialItems;
    savedSerializedRef.current = serializeItems(initialItems);
  }

  const recordChange = useCallback(
    (nextItems: T[]) => {
      const cloned = structuredClone(nextItems);

      if (lastSnapshotRef.current && serializeItems(cloned) === serializeItems(lastSnapshotRef.current)) {
        return;
      }

      if (lastSnapshotRef.current) {
        historyPastRef.current = [
          ...historyPastRef.current.slice(-(EDITOR_MAX_HISTORY_SIZE - 1)),
          lastSnapshotRef.current,
        ];
        historyFutureRef.current = [];
        bumpHistory();
        onRecord?.();
      }

      lastSnapshotRef.current = cloned;
      setIsDirty(savedSerializedRef.current !== null && serializeItems(cloned) !== savedSerializedRef.current);
    },
    [bumpHistory, onRecord, serializeItems],
  );

  const syncSnapshotWithoutHistory = useCallback(() => {
    lastSnapshotRef.current = structuredClone(getItems());
  }, [getItems]);

  const clearFuture = useCallback(() => {
    if (historyFutureRef.current.length === 0) {
      return;
    }

    historyFutureRef.current = [];
    bumpHistory();
  }, [bumpHistory]);

  const markSaved = useCallback(
    (savedItems: T[] = getItems()) => {
      savedSerializedRef.current = serializeItems(savedItems);
      setIsDirty(serializeItems(getItems()) !== savedSerializedRef.current);
    },
    [getItems, serializeItems],
  );

  const applyHistorySnapshot = useCallback(
    (snapshot: T[]) => {
      replaceItems(structuredClone(snapshot));
      setRestoreVersion((version) => version + 1);
      lastSnapshotRef.current = structuredClone(snapshot);
      setIsDirty(savedSerializedRef.current !== null && serializeItems(snapshot) !== savedSerializedRef.current);
      onRestore(getItems);
    },
    [getItems, onRestore, replaceItems, serializeItems],
  );

  const undo = useCallback(() => {
    if (historyPastRef.current.length === 0) {
      return;
    }

    const snapshot = historyPastRef.current[historyPastRef.current.length - 1];
    historyPastRef.current = historyPastRef.current.slice(0, -1);
    historyFutureRef.current = [...historyFutureRef.current, structuredClone(getItems())];
    bumpHistory();

    applyHistorySnapshot(snapshot);
  }, [applyHistorySnapshot, bumpHistory, getItems]);

  const redo = useCallback(() => {
    if (historyFutureRef.current.length === 0) {
      return;
    }

    const snapshot = historyFutureRef.current[historyFutureRef.current.length - 1];
    historyFutureRef.current = historyFutureRef.current.slice(0, -1);
    historyPastRef.current = [
      ...historyPastRef.current.slice(-(EDITOR_MAX_HISTORY_SIZE - 1)),
      structuredClone(getItems()),
    ];
    bumpHistory();

    applyHistorySnapshot(snapshot);
  }, [applyHistorySnapshot, bumpHistory, getItems]);

  const resetHistory = useCallback(
    (nextItems: T[]) => {
      historyPastRef.current = [];
      historyFutureRef.current = [];
      setRestoreVersion((version) => version + 1);
      bumpHistory();

      const cloned = structuredClone(nextItems);

      lastSnapshotRef.current = cloned;
      savedSerializedRef.current = serializeItems(cloned);
      setIsDirty(false);
    },
    [bumpHistory, serializeItems],
  );

  return {
    restoreVersion,
    isDirty,
    canUndo: historyPastRef.current.length > 0,
    canRedo: historyFutureRef.current.length > 0,
    recordChange,
    syncSnapshotWithoutHistory,
    clearFuture,
    markSaved,
    undo,
    redo,
    resetHistory,
  };
};
