import type { TEditorEnvelope } from '@documenso/lib/types/envelope-editor';
import { ZFieldMetaSchema } from '@documenso/lib/types/field-meta';
import { compareFieldsByStackOrder } from '@documenso/lib/utils/fields';
import { clampPercentageBox } from '@documenso/lib/utils/geometry';
import type { Field } from '@prisma/client';
import { FieldType } from '@prisma/client';
import { useCallback, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { EDITOR_DUPLICATE_ITEM_OFFSET } from '../../constants/envelope-editor';
import { createLocalFormId, getOtherPageNumbers, useEditorFormArray } from './use-editor-form-array';
import { type LayerDirection, reorderByDirection, useEditorHistory } from './use-editor-history';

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

  onHistoryRecord?: () => void;
};

const serializeFields = (fields: TLocalField[]) =>
  JSON.stringify(fields.map(({ formId: _formId, id: _id, ...field }) => field));

/** Layering direction for field stacking order. Higher `order` paints on top. */
export type FieldLayerDirection = LayerDirection;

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
  const reordered = reorderByDirection(fields, formIds, direction);

  return reordered ? renumberFieldOrder(reordered) : null;
};

type UseEditorFieldsResponse = {
  restoreVersion: number;
  localFields: TLocalField[];
  isDirty: boolean;
  markSaved: (fields?: TLocalField[]) => void;

  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  clearHistoryFuture: () => void;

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
  moveFieldsByFormId: (formIds: string[], direction: FieldLayerDirection) => void;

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
  onHistoryRecord,
}: EditorFieldsProps): UseEditorFieldsResponse => {
  const [selectedRecipientId, setSelectedRecipientId] = useState<number | null>(null);
  const recordHistoryRef = useRef<((nextFields: TLocalField[]) => void) | null>(null);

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
      recordHistoryRef.current?.(getFields());
      handleFieldsUpdate(getFields);
    },
  });

  const { getItems, replaceItems } = fieldsArray;

  const onRestore = useCallback(
    (getRestoredItems: () => TLocalField[]) => {
      void handleFieldsUpdate(getRestoredItems);
      void handleFieldsFlush?.();
    },
    [handleFieldsFlush, handleFieldsUpdate],
  );

  const history = useEditorHistory<TLocalField>({
    getItems,
    replaceItems,
    serializeItems: serializeFields,
    onRestore,
    onRecord: onHistoryRecord,
  });

  recordHistoryRef.current = history.recordChange;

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
    history.syncSnapshotWithoutHistory();
  };

  const moveFieldsByFormId = useCallback(
    (formIds: string[], direction: FieldLayerDirection) => {
      const currentFields = getItems();
      const selectedSet = new Set(formIds);
      const selectedFields = currentFields.filter((field) => selectedSet.has(field.formId));

      if (selectedFields.length === 0) {
        return;
      }

      const sortedFields = [...currentFields].sort(compareFieldsByStackOrder);
      const targetPages = new Set(selectedFields.map((field) => `${field.envelopeItemId}:${field.page}`));

      for (const pageKey of targetPages) {
        const pageIndices: number[] = [];
        const pageFields: TLocalField[] = [];

        sortedFields.forEach((field, index) => {
          if (`${field.envelopeItemId}:${field.page}` === pageKey) {
            pageIndices.push(index);
            pageFields.push(field);
          }
        });

        const reorderedPageFields = reorderByDirection(pageFields, formIds, direction);

        if (!reorderedPageFields) {
          continue;
        }

        pageIndices.forEach((targetIndex, offset) => {
          sortedFields[targetIndex] = reorderedPageFields[offset];
        });
      }

      const next = renumberFieldOrder(sortedFields);
      const previousOrderByFormId = new Map(currentFields.map((field) => [field.formId, field.order]));
      const hasOrderChanged = next.some((field) => previousOrderByFormId.get(field.formId) !== field.order);

      if (!hasOrderChanged) {
        return;
      }

      replaceItems(next, { shouldTriggerChange: true });
    },
    [getItems, replaceItems],
  );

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

  const resetFormWithHistory = useCallback(
    (fields?: Field[]) => {
      fieldsArray.resetForm(fields);
      history.resetHistory(getItems());
    },
    [fieldsArray.resetForm, getItems, history.resetHistory],
  );

  const selectedRecipient = useMemo(() => {
    return envelope.recipients.find((recipient) => recipient.id === selectedRecipientId) || null;
  }, [selectedRecipientId, envelope.recipients]);

  return {
    restoreVersion: history.restoreVersion,
    // Core state
    localFields: fieldsArray.items,
    isDirty: history.isDirty,
    markSaved: history.markSaved,

    // History
    undo: history.undo,
    redo: history.redo,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    clearHistoryFuture: history.clearFuture,

    // Field operations
    addField,
    setFieldId,
    removeFieldsByFormId: fieldsArray.removeByFormId,
    updateFieldByFormId,
    duplicateField,
    duplicateFieldToAllPages,
    moveFieldsByFormId,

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
