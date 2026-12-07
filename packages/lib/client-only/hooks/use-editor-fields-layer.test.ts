import { EnvelopeContentShapeType, EnvelopeContentType } from '@documenso/lib/types/envelope-content-meta';
import { FieldType } from '@prisma/client';
import { assert, describe, expect, it } from 'vitest';

import { reorderContentsByDirection, type TLocalContent } from './use-editor-contents';
import { renumberFieldOrder, reorderFieldsByDirection, type TLocalField } from './use-editor-fields';

const makeField = (formId: string, order: number): TLocalField => ({
  formId,
  envelopeItemId: 'item-1',
  type: FieldType.TEXT,
  recipientId: 1,
  page: 1,
  positionX: 0,
  positionY: 0,
  width: 10,
  height: 10,
  order,
  fieldMeta: undefined,
});

const orderedIds = (fields: TLocalField[] | null) => {
  assert(fields, 'expected reorder to produce fields');

  return fields.map((field) => field.formId);
};

describe('renumberFieldOrder', () => {
  it('should number fields sequentially from the array position', () => {
    const result = renumberFieldOrder([makeField('a', 5), makeField('b', 2)]);

    expect(result.map((field) => field.order)).toEqual([0, 1]);
  });
});

describe('reorderFieldsByDirection', () => {
  it('should move a field to the front', () => {
    const fields = [makeField('a', 0), makeField('b', 1), makeField('c', 2)];

    expect(orderedIds(reorderFieldsByDirection(fields, ['a'], 'front'))).toEqual(['b', 'c', 'a']);
  });

  it('should move a field to the back', () => {
    const fields = [makeField('a', 0), makeField('b', 1), makeField('c', 2)];

    expect(orderedIds(reorderFieldsByDirection(fields, ['c'], 'back'))).toEqual(['c', 'a', 'b']);
  });

  it('should move a field one step forward', () => {
    const fields = [makeField('a', 0), makeField('b', 1), makeField('c', 2)];

    expect(orderedIds(reorderFieldsByDirection(fields, ['a'], 'forward'))).toEqual(['b', 'a', 'c']);
  });

  it('should not move past the ends', () => {
    const fields = [makeField('a', 0), makeField('b', 1)];

    expect(orderedIds(reorderFieldsByDirection(fields, ['b'], 'forward'))).toEqual(['a', 'b']);
    expect(orderedIds(reorderFieldsByDirection(fields, ['a'], 'backward'))).toEqual(['a', 'b']);
  });

  it('should keep a multi-select block together', () => {
    const fields = [makeField('a', 0), makeField('b', 1), makeField('c', 2), makeField('d', 3)];

    expect(orderedIds(reorderFieldsByDirection(fields, ['b', 'c'], 'front'))).toEqual(['a', 'd', 'b', 'c']);
    expect(orderedIds(reorderFieldsByDirection(fields, ['b', 'c'], 'forward'))).toEqual(['a', 'd', 'b', 'c']);
  });

  it('should return null when nothing is selected', () => {
    const fields = [makeField('a', 0)];

    expect(reorderFieldsByDirection(fields, ['missing'], 'front')).toBeNull();
  });
});

const makeShapeContent = (formId: string, zIndex: number, id?: string): TLocalContent => ({
  id,
  formId,
  envelopeItemId: 'item-1',
  dataContentId: null,
  contentMeta: {
    type: EnvelopeContentType.SHAPE,
    shape: EnvelopeContentShapeType.RECTANGLE,
    page: 1,
    positionX: 10,
    positionY: 10,
    width: 20,
    height: 20,
    zIndex,
    rotation: 0,
    strokeWidth: 1,
    strokeColor: '#000000',
    strokeStyle: 'solid',
    fillColor: null,
    fillOpacity: 1,
  },
});

const orderedContentIds = (contents: TLocalContent[] | null) => {
  assert(contents, 'expected reorder to produce contents');

  return contents.map((content) => content.formId);
};

describe('reorderContentsByDirection', () => {
  it('should move a content to the front and back and renumber zIndex sequentially', () => {
    const contents = [makeShapeContent('a', 0), makeShapeContent('b', 1), makeShapeContent('c', 2)];

    const fronted = reorderContentsByDirection(contents, ['a'], 'front');
    expect(orderedContentIds(fronted)).toEqual(['b', 'c', 'a']);
    expect(fronted?.map((c) => c.contentMeta.zIndex)).toEqual([0, 1, 2]);

    const backed = reorderContentsByDirection(contents, ['c'], 'back');
    expect(orderedContentIds(backed)).toEqual(['c', 'a', 'b']);
    expect(backed?.map((c) => c.contentMeta.zIndex)).toEqual([0, 1, 2]);
  });

  it('should move a content one step forward or backward using deterministic tie-breaking', () => {
    const contents = [
      makeShapeContent('b', 0, 'id-2'),
      makeShapeContent('a', 0, 'id-1'),
      makeShapeContent('c', 1, 'id-3'),
    ];

    const forward = reorderContentsByDirection(contents, ['a'], 'forward');
    expect(orderedContentIds(forward)).toEqual(['b', 'a', 'c']);
    expect(forward?.map((c) => c.contentMeta.zIndex)).toEqual([0, 1, 2]);

    const backward = reorderContentsByDirection(contents, ['c'], 'backward');
    expect(orderedContentIds(backward)).toEqual(['a', 'c', 'b']);
    expect(contents.map((content) => content.contentMeta.zIndex)).toEqual([0, 0, 1]);
    expect(contents.map((content) => content.formId)).toEqual(['b', 'a', 'c']);
  });

  it('should preserve a selected block and ignore missing selections', () => {
    const contents = [
      makeShapeContent('a', 0),
      makeShapeContent('b', 1),
      makeShapeContent('c', 2),
      makeShapeContent('d', 3),
    ];

    expect(orderedContentIds(reorderContentsByDirection(contents, ['b', 'c'], 'forward'))).toEqual([
      'a',
      'd',
      'b',
      'c',
    ]);
    expect(orderedContentIds(reorderContentsByDirection(contents, ['b', 'c'], 'backward'))).toEqual([
      'b',
      'c',
      'a',
      'd',
    ]);
    expect(reorderContentsByDirection(contents, ['missing'], 'front')).toBeNull();
    expect(orderedContentIds(reorderContentsByDirection(contents, ['d'], 'forward'))).toEqual(['a', 'b', 'c', 'd']);
  });
});
