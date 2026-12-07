import type { TRecipientColor } from '@documenso/ui/lib/recipient-colors';
import type { Field, FieldType, Signature } from '@prisma/client';
import type Konva from 'konva';

import type { TFieldMetaSchema } from '../../types/field-meta';
import { toPercentageBox, toPixelRect } from '../../utils/geometry';

export const MIN_FIELD_HEIGHT_PX = 12;
export const MIN_FIELD_WIDTH_PX = 36;

export type FieldToRender = Pick<
  Field,
  'envelopeItemId' | 'recipientId' | 'type' | 'page' | 'customText' | 'inserted' | 'recipientId'
> & {
  renderId: string; // A unique ID for the field in the render.
  width: number;
  height: number;
  positionX: number;
  positionY: number;
  isValidating?: boolean;
  /**
   * When true, the field is actively being edited inline (text/number).
   * Applies the same accent ring treatment as hover for required fields.
   */
  isEditing?: boolean;
  fieldMeta?: TFieldMetaSchema | null;
  signature?: Pick<Signature, 'signatureImageAsBase64' | 'typedSignature'> | null;
};

/**
 * The render type.
 *
 * @default 'edit'
 *
 * - `edit` - The field is rendered in editor page.
 * - `sign` - The field is rendered for the signing page.
 * - `export` - The field is rendered for exporting and sealing into the PDF. No backgrounds, interactive elements, etc.
 */
export type FieldRenderMode = 'edit' | 'sign' | 'export';

export type RenderFieldElementOptions = {
  pageLayer: Konva.Layer;
  pageWidth: number;
  pageHeight: number;
  mode: FieldRenderMode;
  editable?: boolean;
  scale: number;
  color?: TRecipientColor;
  fieldCanvasStyle?: FieldCanvasStyle;
  translations: Record<FieldType, string> | null;
  /**
   * Translated placeholders shown inside an empty field while signing.
   * Used to override the editor-side field type name (e.g. show "Enter Text"
   * instead of "Text" on the recipient signing surface). Only consulted when
   * `mode === 'sign'`.
   */
  signPlaceholders?: Partial<Record<FieldType, string>> | null;
  /**
   * The document's date format setting. When set, DATE values render formatted
   * in `edit` mode so authors see dates exactly as recipients will.
   * Signing and export keep their existing behavior.
   */
  dateFormat?: string | null;
};

export type FieldCanvasStyle = {
  backgroundColor?: string;
  borderColor?: string;
  borderHoverColor?: string;
  borderRadius?: number;
  /** Uniform border width. Ignored when per-side widths are set. */
  borderWidth?: number;
  borderTopWidth?: number;
  borderRightWidth?: number;
  borderBottomWidth?: number;
  borderLeftWidth?: number;
  /** Optional per-side colours (falls back to `borderColor`). */
  borderTopColor?: string;
  borderRightColor?: string;
  borderBottomColor?: string;
  borderLeftColor?: string;
  /**
   * When true, draw an outer accent ring (hover / editing) without changing
   * the field's layout box.
   */
  showAccentRing?: boolean;
  accentRingColor?: string;
  /**
   * Optional idle fields use an asymmetric hover: faint L/T/R + thicker bottom.
   * When set, hover interaction applies these instead of a uniform accent ring.
   */
  hoverBorderTopWidth?: number;
  hoverBorderRightWidth?: number;
  hoverBorderBottomWidth?: number;
  hoverBorderLeftWidth?: number;
  hoverBorderTopColor?: string;
  hoverBorderRightColor?: string;
  hoverBorderBottomColor?: string;
  hoverBorderLeftColor?: string;
  opacity?: number;
};

/**
 * Converts a fields percentage based values to pixel based values.
 *
 * Field geometry is stored as Prisma decimals, hence the `Number` coercion
 * before handing off to the shared percentage helpers.
 */
export const calculateFieldPosition = (
  field: Pick<FieldToRender, 'width' | 'height' | 'positionX' | 'positionY'>,
  pageWidth: number,
  pageHeight: number,
) => {
  const rect = toPixelRect(
    {
      positionX: Number(field.positionX),
      positionY: Number(field.positionY),
      width: Number(field.width),
      height: Number(field.height),
    },
    { width: pageWidth, height: pageHeight },
  );

  return { fieldX: rect.x, fieldY: rect.y, fieldWidth: rect.width, fieldHeight: rect.height };
};

type ConvertPixelToPercentageOptions = {
  positionX: number;
  positionY: number;
  width: number;
  height: number;
  pageWidth: number;
  pageHeight: number;
};

export const convertPixelToPercentage = (options: ConvertPixelToPercentageOptions) => {
  const { positionX, positionY, width, height, pageWidth, pageHeight } = options;

  const box = toPercentageBox({ x: positionX, y: positionY, width, height }, { width: pageWidth, height: pageHeight });

  return { fieldX: box.positionX, fieldY: box.positionY, fieldWidth: box.width, fieldHeight: box.height };
};

type CalculateMultiItemPositionOptions = {
  /**
   * The field width in pixels.
   */
  fieldWidth: number;

  /**
   * The field height in pixels.
   */
  fieldHeight: number;

  /**
   * Total amount of items that will be rendered.
   */
  itemCount: number;

  /**
   * The position of the item in the list.
   *
   * Starts from 0
   */
  itemIndex: number;

  /**
   * The size of the item input, example checkbox box, radio button, etc.
   */
  itemSize: number;

  /**
   * The spacing between the item and text.
   */
  spacingBetweenItemAndText: number;

  /**
   * The inner padding of the field.
   */
  fieldPadding: number;

  /**
   * The direction of the items.
   */
  direction: 'horizontal' | 'vertical';

  type: 'checkbox' | 'radio';
};

/**
 * Calculate the position of a field item such as Checkbox, Radio.
 */
export const calculateMultiItemPosition = (options: CalculateMultiItemPositionOptions) => {
  const {
    fieldWidth,
    fieldHeight,
    itemCount,
    itemIndex,
    itemSize,
    spacingBetweenItemAndText,
    fieldPadding,
    direction,
    type,
  } = options;

  const innerFieldHeight = fieldHeight - fieldPadding * 2;
  const innerFieldWidth = fieldWidth - fieldPadding * 2;
  const innerFieldX = fieldPadding;
  const innerFieldY = fieldPadding;

  if (direction === 'horizontal') {
    const itemHeight = innerFieldHeight;
    const itemWidth = innerFieldWidth / itemCount;

    const y = innerFieldY;
    const x = itemIndex * itemWidth + innerFieldX;

    let itemInputY = y + itemHeight / 2 - itemSize / 2;
    let itemInputX = x;

    // We need a little different logic to center the radio circle icon.
    if (type === 'radio') {
      itemInputX = x + itemSize / 2;
      itemInputY = y + itemHeight / 2;
    }

    const textX = x + itemSize + spacingBetweenItemAndText;
    const textY = y;

    // Multiplied by 2 for extra padding on the right hand side of the text and the next item.
    const textWidth = itemWidth - itemSize - spacingBetweenItemAndText * 2;
    const textHeight = itemHeight;

    return {
      itemInputX,
      itemInputY,
      textX,
      textY,
      textWidth,
      textHeight,
    };
  }

  const itemHeight = innerFieldHeight / itemCount;

  const y = itemIndex * itemHeight + innerFieldY;

  let itemInputY = y + itemHeight / 2 - itemSize / 2;
  let itemInputX = innerFieldX;

  // We need a little different logic to center the radio circle icon.
  if (type === 'radio') {
    itemInputX = innerFieldX + itemSize / 2;
    itemInputY = y + itemHeight / 2;
  }

  const textX = innerFieldX + itemSize + spacingBetweenItemAndText;
  const textY = y;
  const textWidth = innerFieldWidth - itemSize - spacingBetweenItemAndText;
  const textHeight = itemHeight;

  return {
    itemInputX,
    itemInputY,
    textX,
    textY,
    textWidth,
    textHeight,
  };
};
