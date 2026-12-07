import type { TEditorEnvelope } from '@documenso/lib/types/envelope-editor';
import { ZFieldMetaSchema } from '@documenso/lib/types/field-meta';
import { clampPercentageBox } from '@documenso/lib/utils/geometry';
import type { Field } from '@prisma/client';
import { FieldType } from '@prisma/client';
import { useCallback, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { EDITOR_DUPLICATE_ITEM_OFFSET } from '../../constants/envelope-editor';
import { createLocalFormId, getOtherPageNumbers, useEditorFormArray } from './use-editor-form-array';

export const ZLocalFieldSchema = z.object({
  // This is the actual ID of the field if created.
  id: z.number().optional(),
  // This is the local client side ID of the field.
  formId: z.string().min(1),
  // This is the ID of the envelope item to put the field on.
  envelopeItemId: z.string(),
  type: z.nativeEnum(FieldType),
  recipientId: z.number(),
  page: z.number().min(1),
  positionX: z.number().min(0),
  positionY: z.number().min(0),
  width: z.number().min(0),
  height: z.number().min(0),
  order: z.number().int().min(0),
  fieldMeta: ZFieldMetaSchema,
});

export type TLocalField = z.infer<typeof ZLocalFieldSchema>;

type EditorFieldsProps = {
  envelope: TEditorEnvelope;

  handleFieldsUpdate: (getFields: () => TLocalField[]) => unknown;

  /**
   * Called after undo/redo so the queued save can be flushed immediately
   * instead of waiting for the autosave debounce.
   */
  handleFieldsFlush?: () => Promise<void>;
};

/** Maximum number of undo steps kept in memory. */
const MAX_HISTORY_SIZE = 50;

const serializeFields = (fields: TLocalField[]) => JSON.stringify(fields.map(({ formId: _formId, ...field }) => field));

/** Layering direction for field stacking order. Higher `order` paints on top. */
export type FieldLayerDirection = 'front' | 'back' | 'forward' | 'backward';

/** Renumber stacking order sequentially from the array position. */
export const renumberFieldOrder = (fields: TLocalField[]): TLocalField[] =>
  fields.map((field, index) => ({ ...field, order: index }));

/**
 * Pure stacking-order move. The selected block keeps its relative order;
 * single-step moves swap with the non-moving neighbour only.
 */
export const reorderFieldsByDirection = (
  fields: TLocalField[],
  formIds: string[],
  direction: FieldLayerDirection,
): TLocalField[] | null => {
  const selected = new Set(formIds);
  const moving = fields.filter((field) => selected.has(field.formId));

  if (moving.length === 0) {
    return null;
  }

  let next: TLocalField[];

  if (direction === 'front' || direction === 'back') {
    const rest = fields.filter((field) => !selected.has(field.formId));
    next = direction === 'front' ? [...rest, ...moving] : [...moving, ...rest];
  } else {
    next = [...fields];
    const indices = moving.map((field) => next.findIndex((item) => item.formId === field.formId));
    const ordered = direction === 'forward' ? [...indices].sort((a, b) => b - a) : [...indices].sort((a, b) => a - b);

    for (const index of ordered) {
      const neighbour = direction === 'forward' ? index + 1 : index - 1;

      if (neighbour < 0 || neighbour >= next.length || selected.has(next[neighbour].formId)) {
        continue;
      }

      [next[index], next[neighbour]] = [next[neighbour], next[index]];
    }
  }

  return renumberFieldOrder(next);
};

type UseEditorFieldsResponse = {
  localFields: TLocalField[];
  isDirty: boolean;
  markSaved: () => void;

  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;

  // Selected field
  selectedField: TLocalField | undefined;
  setSelectedField: (formId: string | null) => void;

  // Field operations
  addField: (field: Omit<TLocalField, 'formId' | 'order'> & { order?: number }) => TLocalField;
  setFieldId: (formId: string, id: number) => void;
  removeFieldsByFormId: (formIds: string[]) => void;
  updateFieldByFormId: (formId: string, updates: Partial<TLocalField>) => void;
  duplicateField: (field: TLocalField) => TLocalField;
  duplicateFieldToAllPages: (field: TLocalField) => TLocalField[];

  // Field utilities
  getFieldByFormId: (formId: string) => TLocalField | undefined;

  // Selected recipient
  selectedRecipient: TEditorEnvelope['recipients'][number] | null;
  setSelectedRecipient: (recipientId: number | null) => void;

  resetForm: (fields?: Field[]) => void;
};

export const useEditorFields = ({
  envelope,
  handleFieldsUpdate,
  handleFieldsFlush,
}: EditorFieldsProps): UseEditorFieldsResponse => {
  const [selectedRecipientId, setSelectedRecipientId] = useState<number | null>(null);

  const historyPastRef = useRef<TLocalField[][]>([]);
  const historyFutureRef = useRef<TLocalField[][]>([]);
  const lastSnapshotRef = useRef<TLocalField[] | null>(null);
  const savedSerializedRef = useRef<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [, setHistoryVersion] = useState(0);
  const bumpHistory = () => setHistoryVersion((version) => version + 1);

  const fieldsArray = useEditorFormArray<TLocalField, Field>({
    schema: ZLocalFieldSchema,
    sources: envelope.fields,
    mapSource: (field) => ({
      id: field.id,
      envelopeItemId: field.envelopeItemId,
      page: field.page,
      type: field.type,
      positionX: Number(field.positionX),
      positionY: Number(field.positionY),
      width: Number(field.width),
      height: Number(field.height),
      order: field.order,
      recipientId: field.recipientId,
      fieldMeta: field.fieldMeta ? ZFieldMetaSchema.parse(field.fieldMeta) : undefined,
    }),
    onChange: (getFields) => {
      const nextFields = structuredClone(getFields());

      if (lastSnapshotRef.current) {
        historyPastRef.current = [...historyPastRef.current.slice(-(MAX_HISTORY_SIZE - 1)), lastSnapshotRef.current];
        historyFutureRef.current = [];
        bumpHistory();
      }

      lastSnapshotRef.current = nextFields;
      setIsDirty(savedSerializedRef.current !== null && serializeFields(nextFields) !== savedSerializedRef.current);

      handleFieldsUpdate(getFields);
    },
  });

  const { getItems, replaceItems } = fieldsArray;

  if (lastSnapshotRef.current === null) {
    const initialFields = structuredClone(getItems());

    lastSnapshotRef.current = initialFields;
    savedSerializedRef.current = serializeFields(initialFields);
  }

  const setSelectedRecipient = useCallback(
    (recipientId: number | null) => {
      const foundRecipient = envelope.recipients.find((recipient) => recipient.id === recipientId);

      setSelectedRecipientId(foundRecipient?.id ?? null);
    },
    [envelope.recipients],
  );

  const setSelectedField = useCallback(
    (formId: string | null, bypassCheck = false) => {
      const foundField = formId ? fieldsArray.findItem(formId) : undefined;

      if (foundField) {
        setSelectedRecipient(foundField.recipientId);
      }

      fieldsArray.setSelected(formId, bypassCheck);
    },
    [fieldsArray.findItem, fieldsArray.setSelected, setSelectedRecipient],
  );

  const getMaxFieldOrder = useCallback(
    () => fieldsArray.getItems().reduce((max, field) => Math.max(max, field.order ?? -1), -1),
    [fieldsArray.getItems],
  );

  const addField = useCallback(
    (fieldData: Omit<TLocalField, 'formId' | 'order'> & { order?: number }): TLocalField => {
      const field: TLocalField = clampPercentageBox({
        ...fieldData,
        order: fieldData.order ?? getMaxFieldOrder() + 1,
        formId: createLocalFormId(),
      });

      fieldsArray.appendItems([field]);
      setSelectedField(field.formId, true);

      return field;
    },
    [fieldsArray.appendItems, getMaxFieldOrder, setSelectedField],
  );

  const setFieldId = (formId: string, id: number) => {
    fieldsArray.updateByFormId(formId, (field) => ({ ...field, id }), { shouldTriggerChange: false });
  };

  const updateFieldByFormId = useCallback(
    (formId: string, updates: Partial<TLocalField>) => {
      fieldsArray.updateByFormId(formId, (field) => clampPercentageBox({ ...field, ...updates }));
    },
    [fieldsArray.updateByFormId],
  );

  const duplicateField = useCallback(
    (field: TLocalField): TLocalField => {
      const newField: TLocalField = {
        ...structuredClone(field),
        id: undefined,
        formId: createLocalFormId(),
        order: getMaxFieldOrder() + 1,
        positionX: field.positionX + EDITOR_DUPLICATE_ITEM_OFFSET,
        positionY: field.positionY + EDITOR_DUPLICATE_ITEM_OFFSET,
      };

      fieldsArray.appendItems([newField]);

      return newField;
    },
    [fieldsArray.appendItems, getMaxFieldOrder],
  );

  const duplicateFieldToAllPages = useCallback(
    (field: TLocalField): TLocalField[] => {
      const nextOrder = getMaxFieldOrder() + 1;

      const newFields = getOtherPageNumbers(field.page).map(
        (page, index): TLocalField => ({
          ...structuredClone(field),
          id: undefined,
          formId: createLocalFormId(),
          order: nextOrder + index,
          page,
        }),
      );

      if (newFields.length > 0) {
        fieldsArray.appendItems(newFields);
      }

      return newFields;
    },
    [fieldsArray.appendItems, getMaxFieldOrder],
  );

  const markSaved = useCallback(() => {
    savedSerializedRef.current = serializeFields(getItems());
    setIsDirty(false);
  }, [getItems]);

  const applyHistorySnapshot = useCallback(
    (snapshot: TLocalField[]) => {
      replaceItems(structuredClone(snapshot));
      lastSnapshotRef.current = structuredClone(snapshot);
      setIsDirty(savedSerializedRef.current !== null && serializeFields(snapshot) !== savedSerializedRef.current);
      void handleFieldsUpdate(getItems);
      void handleFieldsFlush?.();
    },
    [getItems, handleFieldsFlush, handleFieldsUpdate, replaceItems],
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
  }, [applyHistorySnapshot, getItems]);

  const redo = useCallback(() => {
    if (historyFutureRef.current.length === 0) {
      return;
    }

    const snapshot = historyFutureRef.current[historyFutureRef.current.length - 1];
    historyFutureRef.current = historyFutureRef.current.slice(0, -1);
    historyPastRef.current = [...historyPastRef.current.slice(-(MAX_HISTORY_SIZE - 1)), structuredClone(getItems())];
    bumpHistory();

    applyHistorySnapshot(snapshot);
  }, [applyHistorySnapshot, getItems]);

  const resetFormWithHistory = useCallback(
    (fields?: Field[]) => {
      historyPastRef.current = [];
      historyFutureRef.current = [];
      bumpHistory();

      fieldsArray.resetForm(fields);

      const nextFields = structuredClone(getItems());

      lastSnapshotRef.current = nextFields;
      savedSerializedRef.current = serializeFields(nextFields);
      setIsDirty(false);
    },
    [fieldsArray.resetForm, getItems],
  );

  const selectedRecipient = useMemo(() => {
    return envelope.recipients.find((recipient) => recipient.id === selectedRecipientId) || null;
  }, [selectedRecipientId, envelope.recipients]);

  return {
    // Core state
    localFields: fieldsArray.items,
    isDirty,
    markSaved,

    // History
    undo,
    redo,
    canUndo: historyPastRef.current.length > 0,
    canRedo: historyFutureRef.current.length > 0,

    // Field operations
    addField,
    setFieldId,
    removeFieldsByFormId: fieldsArray.removeByFormId,
    updateFieldByFormId,
    duplicateField,
    duplicateFieldToAllPages,

    // Field utilities
    getFieldByFormId: fieldsArray.findItem,

    // Selected field
    selectedField: fieldsArray.selectedItem,
    setSelectedField,

    // Selected recipient
    selectedRecipient,
    setSelectedRecipient,

    resetForm: resetFormWithHistory,
  };
};
