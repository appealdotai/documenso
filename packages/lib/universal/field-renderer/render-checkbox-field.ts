import Konva from 'konva';
import { match } from 'ts-pattern';

import { DEFAULT_STANDARD_FONT_SIZE } from '../../constants/pdf';
import type { TCheckboxFieldMeta } from '../../types/field-meta';
import { parseCheckboxCustomText } from '../../utils/fields';
import {
  createFieldHoverInteraction,
  konvaTextFill,
  konvaTextFontFamily,
  upsertFieldGroup,
  upsertFieldRect,
} from './field-generic-items';
import type { FieldToRender, RenderFieldElementOptions } from './field-renderer';
import { calculateFieldPosition, calculateMultiItemPosition } from './field-renderer';

// Do not change any of these values without consulting with the team.
export const CHECKBOX_FIELD_PADDING = 2;
export const CHECKBOX_SPACING_BETWEEN_ITEM_AND_TEXT = 2;

const checkboxFieldPadding = CHECKBOX_FIELD_PADDING;
const spacingBetweenCheckboxAndText = CHECKBOX_SPACING_BETWEEN_ITEM_AND_TEXT;

const calculateCheckboxSize = (fontSize: number) => {
  return fontSize;
};

/**
 * Minimum pixel size so the field can shrink until left/right (and top/bottom)
 * insets match `CHECKBOX_FIELD_PADDING` around the checkbox square(s).
 */
export const getCheckboxFieldMinSizePx = ({
  fontSize = DEFAULT_STANDARD_FONT_SIZE,
  itemCount = 1,
  direction = 'vertical',
}: {
  fontSize?: number;
  itemCount?: number;
  direction?: 'vertical' | 'horizontal';
}) => {
  const itemSize = calculateCheckboxSize(fontSize);
  const padding = checkboxFieldPadding * 2;
  const count = Math.max(1, itemCount);

  if (direction === 'horizontal') {
    return {
      minWidth: padding + itemSize * count,
      minHeight: padding + itemSize,
    };
  }

  return {
    minWidth: padding + itemSize,
    minHeight: padding + itemSize * count,
  };
};

export const renderCheckboxFieldElement = (field: FieldToRender, options: RenderFieldElementOptions) => {
  const { pageWidth, pageHeight, pageLayer, mode, color } = options;

  const checkboxMeta: TCheckboxFieldMeta | null = (field.fieldMeta as TCheckboxFieldMeta) || null;
  const checkboxValues = checkboxMeta?.values || [];
  const fontSize = checkboxMeta?.fontSize || DEFAULT_STANDARD_FONT_SIZE;
  const direction = checkboxMeta?.direction || 'vertical';

  // Recipient signing and sealed PDF hug the checkbox square(s); editor keeps the authored size for labels.
  const shouldShrinkToCheckbox = mode === 'sign' || mode === 'export';
  const fieldToRender: FieldToRender = shouldShrinkToCheckbox
    ? (() => {
        const { minWidth, minHeight } = getCheckboxFieldMinSizePx({
          fontSize,
          itemCount: checkboxValues.length || 1,
          direction,
        });

        return {
          ...field,
          width: (minWidth / pageWidth) * 100,
          height: (minHeight / pageHeight) * 100,
        };
      })()
    : field;

  const { fieldWidth, fieldHeight } = calculateFieldPosition(fieldToRender, pageWidth, pageHeight);

  const isFirstRender = !pageLayer.findOne(`#${field.renderId}`);

  // Clear previous children and listeners to re-render fresh.
  const fieldGroup = upsertFieldGroup(fieldToRender, options);
  fieldGroup.removeChildren();
  fieldGroup.off('transform');

  if (isFirstRender) {
    pageLayer.add(fieldGroup);
  }

  const fieldRect = upsertFieldRect(fieldToRender, options, fieldGroup);
  fieldGroup.add(fieldRect);

  // Handle rescaling items during transforms.
  fieldGroup.on('transform', () => {
    const groupScaleX = fieldGroup.scaleX();
    const groupScaleY = fieldGroup.scaleY();

    const fieldRect = fieldGroup.findOne('.field-rect');

    if (!fieldRect) {
      return;
    }

    const rectWidth = fieldRect.width() * groupScaleX;
    const rectHeight = fieldRect.height() * groupScaleY;

    const squares = fieldGroup
      .find('.checkbox-square')
      .sort((a, b) => a.id().localeCompare(b.id(), undefined, { numeric: true }));
    const checkmarks = fieldGroup
      .find('.checkbox-checkmark')
      .sort((a, b) => a.id().localeCompare(b.id(), undefined, { numeric: true }));
    const text = fieldGroup
      .find('.checkbox-text')
      .sort((a, b) => a.id().localeCompare(b.id(), undefined, { numeric: true }));

    const groupedItems = squares.map((square, i) => ({
      squareElement: square,
      checkmarkElement: checkmarks[i],
      textElement: text[i],
    }));

    groupedItems.forEach((item, i) => {
      const { squareElement, checkmarkElement, textElement } = item;

      const { itemInputX, itemInputY, textX, textY, textWidth, textHeight } = calculateMultiItemPosition({
        fieldWidth: rectWidth,
        fieldHeight: rectHeight,
        itemCount: checkboxValues.length,
        itemIndex: i,
        itemSize: calculateCheckboxSize(fontSize),
        spacingBetweenItemAndText: spacingBetweenCheckboxAndText,
        fieldPadding: checkboxFieldPadding,
        direction,
        type: 'checkbox',
      });

      squareElement.setAttrs({
        x: itemInputX,
        y: itemInputY,
        scaleX: 1,
        scaleY: 1,
      });

      checkmarkElement.setAttrs({
        x: itemInputX,
        y: itemInputY,
      });

      textElement?.setAttrs({
        x: textX,
        y: textY,
        scaleX: 1,
        scaleY: 1,
        width: textWidth,
        height: textHeight,
      });
    });

    fieldRect.setAttrs({
      width: rectWidth,
      height: rectHeight,
    });

    fieldGroup.scale({
      x: 1,
      y: 1,
    });

    pageLayer.batchDraw();
  });

  const checkedValues: number[] = field.customText ? parseCheckboxCustomText(field.customText) : [];

  // Recipient signing and sealed PDF only render the tick; option wording lives on the PDF.
  const shouldRenderOptionText = mode === 'edit';

  checkboxValues.forEach(({ value, checked }, index) => {
    const isCheckboxChecked = match(mode)
      .with('edit', () => checked)
      .with('sign', () => checkedValues.includes(index))
      .with('export', () => {
        // If it's read-only, check the originally checked state.
        if (checkboxMeta?.readOnly) {
          return checked;
        }

        return checkedValues.includes(index);
      })
      .exhaustive();

    const itemSize = calculateCheckboxSize(fontSize);

    const { itemInputX, itemInputY, textX, textY, textWidth, textHeight } = calculateMultiItemPosition({
      fieldWidth,
      fieldHeight,
      itemCount: checkboxValues.length,
      itemIndex: index,
      itemSize,
      spacingBetweenItemAndText: spacingBetweenCheckboxAndText,
      fieldPadding: checkboxFieldPadding,
      direction,
      type: 'checkbox',
    });

    const square = new Konva.Rect({
      internalCheckboxIndex: index,
      id: `checkbox-square-${index}`,
      name: 'checkbox-square',
      x: itemInputX,
      y: itemInputY,
      width: itemSize,
      height: itemSize,
      stroke: '#374151',
      strokeWidth: 1.5,
      cornerRadius: 2,
      fill: 'white',
    });

    const checkboxScale = itemSize / 16;

    // Konva only fires a click when press and release hit the same shape, so the checkmark must not
    // intercept hits meant for the square beneath it.
    const checkmark = new Konva.Line({
      internalCheckboxIndex: index,
      id: `checkbox-checkmark-${index}`,
      name: 'checkbox-checkmark',
      x: itemInputX,
      y: itemInputY,
      strokeWidth: 2,
      stroke: '#111827',
      points: [3, 8, 7, 12, 13, 4],
      scale: { x: checkboxScale, y: checkboxScale },
      visible: isCheckboxChecked,
      listening: false,
    });

    fieldGroup.add(square);
    fieldGroup.add(checkmark);

    if (shouldRenderOptionText) {
      const text = new Konva.Text({
        internalCheckboxIndex: index,
        id: `checkbox-text-${index}`,
        name: 'checkbox-text',
        x: textX,
        y: textY,
        text: value,
        width: textWidth,
        height: textHeight,
        fontSize,
        fontFamily: konvaTextFontFamily,
        fill: konvaTextFill,
        verticalAlign: 'middle',
      });

      fieldGroup.add(text);
    }
  });

  if (color !== 'readOnly' && mode !== 'export') {
    createFieldHoverInteraction({ fieldGroup, fieldRect, options });
  }

  return {
    fieldGroup,
    isFirstRender,
  };
};
