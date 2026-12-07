import { useAnalytics } from '@documenso/lib/client-only/hooks/use-analytics';
import { usePageRenderer } from '@documenso/lib/client-only/hooks/use-page-renderer';
import {
  type PageRenderData,
  useCurrentEnvelopeRender,
} from '@documenso/lib/client-only/providers/envelope-render-provider';
import { useOptionalSession } from '@documenso/lib/client-only/providers/session';
import { DIRECT_TEMPLATE_RECIPIENT_EMAIL } from '@documenso/lib/constants/direct-templates';
import { isBase64Image } from '@documenso/lib/constants/signatures';
import type { TRecipientActionAuth } from '@documenso/lib/types/document-auth';
import type { TEnvelope } from '@documenso/lib/types/envelope';
import { ZFullFieldSchema } from '@documenso/lib/types/field';
import {
  type TDateFieldMeta,
  type TDropdownFieldMeta,
  type TNumberFieldMeta,
  type TTextFieldMeta,
  ZDateFieldMeta,
  ZDropdownFieldMeta,
  ZNumberFieldMeta,
  ZTextFieldMeta,
} from '@documenso/lib/types/field-meta';
import { renderStaticContents } from '@documenso/lib/universal/content-renderer/render-static-contents';
import {
  createFieldCanvasStyleCache,
  type FieldCanvasStyleCache,
} from '@documenso/lib/universal/field-renderer/field-canvas-style';
import { createSpinner } from '@documenso/lib/universal/field-renderer/field-generic-items';
import { renderField } from '@documenso/lib/universal/field-renderer/render-field';
import { isFieldUnsignedAndRequired } from '@documenso/lib/utils/advanced-fields-helpers';
import { areContentsImprinted } from '@documenso/lib/utils/envelope';
import {
  getClientSideFieldSignPlaceholders,
  getClientSideFieldTranslations,
  sortFieldsByStackOrder,
} from '@documenso/lib/utils/fields';
import { extractFullInitials } from '@documenso/lib/utils/recipient-formatter';
import type { TSignEnvelopeFieldValue } from '@documenso/trpc/server/envelope-router/sign-envelope-field.types';
import { EnvelopeRecipientFieldTooltip } from '@documenso/ui/components/document/envelope-recipient-field-tooltip';
import { EnvelopeFieldToolTip } from '@documenso/ui/components/field/envelope-field-tooltip';
import { useToast } from '@documenso/ui/primitives/use-toast';
import { Trans, useLingui } from '@lingui/react/macro';
import { type Field, FieldType, type Recipient, RecipientRole, type Signature, SigningStatus } from '@prisma/client';
import type Konva from 'konva';
import type { KonvaEventObject } from 'konva/lib/Node';
import { useEffect, useMemo, useRef, useState } from 'react';
import { match } from 'ts-pattern';

import { useEmbedSigningContext } from '~/components/embed/embed-signing-context';
import { handleCheckboxFieldClick } from '~/utils/field-signing/checkbox-field';
import { handleEmailFieldClick } from '~/utils/field-signing/email-field';
import { handleInitialsFieldClick } from '~/utils/field-signing/initial-field';
import { handleNameFieldClick } from '~/utils/field-signing/name-field';
import { handleSignatureFieldClick, signatureDialogResultToFieldValue } from '~/utils/field-signing/signature-field';
import { runSignatureFieldAction } from '~/utils/field-signing/signature-field-auth';

import { useRequiredDocumentSigningAuthContext } from '../document-signing/document-signing-auth-provider';
import { useRequiredEnvelopeSigningContext } from '../document-signing/envelope-signing-provider';
import { InlineDateOverlay } from './inline-date-overlay';
import { InlineDropdownOverlay } from './inline-dropdown-overlay';
import { InlineFieldOverlay } from './inline-field-overlay';

type GenericLocalField = TEnvelope['fields'][number] & {
  recipient: Pick<Recipient, 'id' | 'name' | 'email' | 'signingStatus'>;
};

const getFieldSignatureCacheKey = (field: Field & { signature?: Signature | null }) => {
  return field.signature?.signatureImageAsBase64 || field.signature?.typedSignature || '';
};

type InlineSignableFieldType =
  | typeof FieldType.NUMBER
  | typeof FieldType.TEXT
  | typeof FieldType.DROPDOWN
  | typeof FieldType.DATE;

const isInlineSignableFieldType = (type: FieldType): type is InlineSignableFieldType => {
  return type === FieldType.NUMBER || type === FieldType.TEXT || type === FieldType.DROPDOWN || type === FieldType.DATE;
};

export const EnvelopeSignerPageRenderer = ({ pageData }: { pageData: PageRenderData }) => {
  const { t, i18n } = useLingui();
  const { currentEnvelopeItem, contentImages, setRenderError } = useCurrentEnvelopeRender();
  const { sessionData } = useOptionalSession();

  const { executeActionAuthProcedure } = useRequiredDocumentSigningAuthContext();
  const { toast } = useToast();
  const analytics = useAnalytics();

  const {
    envelopeData,
    recipient,
    recipientFields,
    recipientFieldsRemaining,
    showPendingFieldTooltip,
    signField: signFieldInternal,
    email: emailState,
    setEmail,
    fullName: fullNameState,
    setFullName,
    signature: signatureState,
    profileSignature,
    hasCompletedSignatureActionAuth,
    markSignatureActionAuthCompleted,
    recipientActionAuthRequired,
    selectedAssistantRecipientFields,
    selectedAssistantRecipient,
    isDirectTemplate,
    signingFieldHighlightColors,
  } = useRequiredEnvelopeSigningContext();

  // Note: We're using refs here due to the closure within the signField function.
  const fullName = useRef(fullNameState);
  const email = useRef(emailState);
  const signatureSuggestion = useRef(signatureState);
  const profileSignatureRef = useRef(profileSignature);
  const hasCompletedSignatureActionAuthRef = useRef(hasCompletedSignatureActionAuth);
  const recipientFieldsRef = useRef(recipientFields);

  useEffect(() => {
    fullName.current = fullNameState;
    email.current = emailState;
    signatureSuggestion.current = signatureState;
    profileSignatureRef.current = profileSignature;
    hasCompletedSignatureActionAuthRef.current = hasCompletedSignatureActionAuth;
    recipientFieldsRef.current = recipientFields;
  }, [fullNameState, emailState, signatureState, profileSignature, hasCompletedSignatureActionAuth, recipientFields]);

  const cachedRenderFields = useRef<Map<number, Field & { signature?: Signature | null }>>(new Map());
  const prevShowPendingFieldTooltip = useRef(showPendingFieldTooltip);

  const [activeInlineFieldId, setActiveInlineFieldId] = useState<number | null>(null);
  const activeInlineFieldIdRef = useRef(activeInlineFieldId);
  const previousActiveInlineFieldIdRef = useRef<number | null>(null);
  const setActiveInlineFieldIdRef = useRef(setActiveInlineFieldId);

  useEffect(() => {
    activeInlineFieldIdRef.current = activeInlineFieldId;
    setActiveInlineFieldIdRef.current = setActiveInlineFieldId;
  }, [activeInlineFieldId]);

  const { onFieldSigned, onFieldUnsigned, onSignatureChanged } = useEmbedSigningContext() || {};

  const { stage, pageLayer, konvaContainer, unscaledViewport } = usePageRenderer(
    ({ stage, pageLayer }) => createPageCanvas(stage, pageLayer),
    pageData,
  );

  const { scale, pageNumber } = pageData;

  const { envelope } = envelopeData;

  const localPageFields = useMemo(() => {
    let fieldsToRender = recipientFields;

    if (recipient.role === RecipientRole.ASSISTANT) {
      fieldsToRender = selectedAssistantRecipientFields;
    }

    return (
      fieldsToRender
        .filter((field) => field.page === pageNumber && field.envelopeItemId === currentEnvelopeItem?.id)
        // Paint order follows the persisted stacking order (higher = on top).
        .sort((a, b) => a.order - b.order || a.id - b.id)
    );
  }, [recipientFields, selectedAssistantRecipientFields, pageNumber, currentEnvelopeItem?.id]);

  /**
   * Returns fields that have been fully signed by other recipients for this specific
   * page.
   */
  const localPageOtherRecipientFields = useMemo((): GenericLocalField[] => {
    const signedRecipients = envelope.recipients.filter(
      (recipient) => recipient.signingStatus === SigningStatus.SIGNED,
    );

    return signedRecipients.flatMap((recipient) => {
      return recipient.fields
        .filter(
          (field) =>
            field.page === pageNumber &&
            field.envelopeItemId === currentEnvelopeItem?.id &&
            (field.inserted || field.fieldMeta?.readOnly),
        )
        .map((field) => ({
          ...field,
          recipient: {
            id: recipient.id,
            name: recipient.name,
            email: recipient.email,
            signingStatus: recipient.signingStatus,
            role: recipient.role,
          },
        }));
    });
  }, [envelope.recipients, pageNumber, currentEnvelopeItem?.id]);

  const orderedPageFields = useMemo(() => {
    const uniqueFields = new Map<number, { id: number; order: number }>();

    for (const field of [...localPageFields, ...localPageOtherRecipientFields]) {
      uniqueFields.set(field.id, { id: field.id, order: field.order });
    }

    return sortFieldsByStackOrder([...uniqueFields.values()]);
  }, [localPageFields, localPageOtherRecipientFields]);

  const unsafeRenderFieldOnLayer = (
    unparsedField: Field & { signature?: Signature | null },
    fieldCanvasStyleCache: FieldCanvasStyleCache,
  ) => {
    if (!pageLayer.current) {
      console.error('Layer not loaded yet');
      return;
    }

    const fieldToRender = ZFullFieldSchema.parse(unparsedField);

    const isValidating = showPendingFieldTooltip && isFieldUnsignedAndRequired(fieldToRender);

    const color = fieldToRender.fieldMeta?.readOnly ? 'readOnly' : isValidating ? 'orange' : 'green';

    const { fieldGroup } = renderField({
      scale,
      pageLayer: pageLayer.current,
      field: {
        renderId: fieldToRender.id.toString(),
        ...fieldToRender,
        width: Number(fieldToRender.width),
        height: Number(fieldToRender.height),
        positionX: Number(fieldToRender.positionX),
        positionY: Number(fieldToRender.positionY),
        isValidating,
        isEditing: activeInlineFieldIdRef.current === fieldToRender.id,
        signature: unparsedField.signature,
      },
      translations: getClientSideFieldTranslations(i18n),
      signPlaceholders: getClientSideFieldSignPlaceholders(i18n),
      pageWidth: unscaledViewport.width,
      pageHeight: unscaledViewport.height,
      color,
      mode: 'sign',
      fieldCanvasStyleCache,
      brandingColors: signingFieldHighlightColors,
    });

    const handleFieldGroupClick = (e: KonvaEventObject<Event>) => {
      // Force any active HTML input (like inline fields) to blur and commit
      // before processing the Konva click which might open a new field.
      if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }

      const currentTarget = e.currentTarget as Konva.Group;
      const target = e.target as Konva.Shape;

      const fieldRect = fieldGroup.findOne('.field-rect');
      const fieldWidth = fieldRect ? fieldRect.width() : fieldGroup.width();
      const fieldHeight = fieldRect ? fieldRect.height() : fieldGroup.height();

      const foundField = localPageFields.find((f) => f.id === unparsedField.id);
      const foundLoadingGroup = currentTarget.findOne('.loading-spinner-group');

      if (!foundField || foundLoadingGroup || foundField.fieldMeta?.readOnly) {
        return;
      }

      let localEmail: string | null = email.current;
      let localFullName: string | null = fullName.current;
      let placeholderEmail: string | null = null;

      if (recipient.role === RecipientRole.ASSISTANT) {
        localEmail = selectedAssistantRecipient?.email || null;
        localFullName = selectedAssistantRecipient?.name || null;
      }

      // Allows us let the user set a different email than their current logged in email.
      if (isDirectTemplate) {
        placeholderEmail = sessionData?.user?.email || email.current || recipient.email;

        if (!placeholderEmail || placeholderEmail === DIRECT_TEMPLATE_RECIPIENT_EMAIL) {
          placeholderEmail = null;
        }
      }

      const loadingSpinnerGroup = createSpinner({
        fieldWidth,
        fieldHeight,
      });

      const parsedFoundField = ZFullFieldSchema.parse(foundField);

      match(parsedFoundField)
        /**
         * CHECKBOX FIELD.
         */
        .with({ type: FieldType.CHECKBOX }, (field) => {
          const clickedCheckboxIndex = Number(target.getAttr('internalCheckboxIndex'));

          if (Number.isNaN(clickedCheckboxIndex)) {
            return;
          }

          void handleCheckboxFieldClick({ field, clickedCheckboxIndex })
            .then(async (payload) => {
              if (payload) {
                fieldGroup.add(loadingSpinnerGroup);
                await signField(field.id, payload);
              }
            })
            .finally(() => {
              loadingSpinnerGroup.destroy();
            });
        })
        /**
         * RADIO FIELD.
         */
        .with({ type: FieldType.RADIO }, (field) => {
          const selectedRadioIndex = Number(target.getAttr('internalRadioIndex'));
          const fieldCustomText = Number(field.customText);

          if (Number.isNaN(selectedRadioIndex)) {
            return;
          }

          fieldGroup.add(loadingSpinnerGroup);

          // Uncheck the value if it's already pressed.
          const value = field.inserted && selectedRadioIndex === fieldCustomText ? null : selectedRadioIndex;

          void signField(field.id, {
            type: FieldType.RADIO,
            value,
          }).finally(() => {
            loadingSpinnerGroup.destroy();
          });
        })
        /**
         * NUMBER FIELD — inline HTML overlay (no dialog).
         */
        .with({ type: FieldType.NUMBER }, (field) => {
          loadingSpinnerGroup.destroy();
          setActiveInlineFieldIdRef.current(field.id);
        })
        /**
         * TEXT FIELD — inline HTML overlay (no dialog).
         */
        .with({ type: FieldType.TEXT }, (field) => {
          loadingSpinnerGroup.destroy();
          setActiveInlineFieldIdRef.current(field.id);
        })
        /**
         * EMAIL FIELD.
         */
        .with({ type: FieldType.EMAIL }, (field) => {
          void handleEmailFieldClick({ field, email: localEmail, placeholderEmail })
            .then(async (payload) => {
              if (payload) {
                fieldGroup.add(loadingSpinnerGroup);
                await signField(field.id, payload);
              }

              if (payload?.value) {
                setEmail(payload.value);
              }
            })
            .finally(() => {
              loadingSpinnerGroup.destroy();
            });
        })
        /**
         * INITIALS FIELD.
         */
        .with({ type: FieldType.INITIALS }, (field) => {
          const initials = localFullName ? extractFullInitials(localFullName) : null;

          void handleInitialsFieldClick({ field, initials })
            .then(async (payload) => {
              if (payload) {
                fieldGroup.add(loadingSpinnerGroup);
                await signField(field.id, payload);
              }
            })
            .finally(() => {
              loadingSpinnerGroup.destroy();
            });
        })
        /**
         * NAME FIELD.
         */
        .with({ type: FieldType.NAME }, (field) => {
          void handleNameFieldClick({ field, name: localFullName })
            .then(async (payload) => {
              if (payload) {
                fieldGroup.add(loadingSpinnerGroup);
                await signField(field.id, payload);
              }

              if (payload?.value) {
                setFullName(payload.value);
              }
            })
            .finally(() => {
              loadingSpinnerGroup.destroy();
            });
        })
        /**
         * DROPDOWN FIELD — inline HTML overlay (no dialog).
         */
        .with({ type: FieldType.DROPDOWN }, (field) => {
          loadingSpinnerGroup.destroy();
          setActiveInlineFieldIdRef.current(field.id);
        })
        /**
         * DATE FIELD — inline HTML overlay (no dialog).
         */
        .with({ type: FieldType.DATE }, (field) => {
          loadingSpinnerGroup.destroy();
          setActiveInlineFieldIdRef.current(field.id);
        })
        /**
         * SIGNATURE FIELD.
         */
        .with({ type: FieldType.SIGNATURE }, (field) => {
          void handleSignatureFieldClick({
            field,
            recipientFields: recipientFieldsRef.current,
            fullName: fullName.current,
            suggestedSignature: signatureSuggestion.current,
            profileSignature: profileSignatureRef.current,
            typedSignatureEnabled: envelope.documentMeta.typedSignatureEnabled,
            uploadSignatureEnabled: envelope.documentMeta.uploadSignatureEnabled,
            drawSignatureEnabled: envelope.documentMeta.drawSignatureEnabled,
          })
            .then(async (result) => {
              if (!result) {
                return;
              }

              fieldGroup.add(loadingSpinnerGroup);

              const payload = signatureDialogResultToFieldValue(result);

              await runSignatureFieldAction({
                result,
                hasAuthedOnceThisSession: hasCompletedSignatureActionAuthRef.current,
                recipientActionAuthRequired,
                markSignatureActionAuthCompleted,
                executeActionAuthProcedure,
                onApply: async (authOptions) => {
                  await signField(field.id, payload, authOptions);
                },
                onRemove: async (authOptions) => {
                  await signField(field.id, payload, authOptions);
                },
              });

              onSignatureChanged?.(payload.value);
            })
            .finally(() => {
              loadingSpinnerGroup.destroy();
            });
        })
        /**
         * SHAPE FIELD — decorative, no interaction.
         */
        .with({ type: FieldType.SHAPE }, () => {
          loadingSpinnerGroup.destroy();
        })
        .exhaustive();
    };

    // Not pointerdown: the dialog would mount and focus its input, then the browser's mousedown
    // default action would move focus to <body>.
    fieldGroup.off('pointerclick');
    fieldGroup.on('pointerclick', handleFieldGroupClick);
  };

  const renderFieldOnLayer = (
    unparsedField: Field & { signature?: Signature | null },
    fieldCanvasStyleCache: FieldCanvasStyleCache,
  ) => {
    try {
      unsafeRenderFieldOnLayer(unparsedField, fieldCanvasStyleCache);
    } catch (err) {
      console.error(err);

      analytics.captureException(err, {
        source: 'signing',
        location: 'page_render',
        recipientId: recipient.id,
        envelopeId: envelope.id,
      });

      setRenderError(true);
    }
  };

  const renderFields = () => {
    if (!pageLayer.current) {
      console.error('Layer not loaded yet');
      return;
    }

    const fieldCanvasStyleCache = createFieldCanvasStyleCache();

    // Render current recipient fields which have changed or are not currently rendered.
    for (const field of localPageFields) {
      const existingCachedField = cachedRenderFields.current.get(field.id);
      const isFieldCurrentlyRendered = pageLayer.current.findOne(`#${field.id}`);

      if (
        !isFieldCurrentlyRendered ||
        !existingCachedField ||
        existingCachedField.inserted !== field.inserted ||
        existingCachedField.customText !== field.customText ||
        getFieldSignatureCacheKey(existingCachedField) !== getFieldSignatureCacheKey(field)
      ) {
        renderFieldOnLayer(field, fieldCanvasStyleCache);
        cachedRenderFields.current.set(field.id, field);
      }
    }

    // Render other recipient signed and inserted fields.
    for (const field of localPageOtherRecipientFields) {
      try {
        const { fieldGroup } = renderField({
          scale,
          pageLayer: pageLayer.current,
          field: {
            renderId: field.id.toString(),
            ...field,
            width: Number(field.width),
            height: Number(field.height),
            positionX: Number(field.positionX),
            positionY: Number(field.positionY),
            fieldMeta: field.fieldMeta,
          },
          translations: getClientSideFieldTranslations(i18n),
          pageWidth: unscaledViewport.width,
          pageHeight: unscaledViewport.height,
          color: 'readOnly',
          editable: false,
          mode: 'sign',
          fieldCanvasStyleCache,
          brandingColors: signingFieldHighlightColors,
        });

        // Other-recipient fields are display-only — they have no click handlers
        // and shouldn't intercept events meant for the current recipient's
        // fields. Disable hit detection on the entire group.
        fieldGroup.listening(false);
      } catch (err) {
        console.error('Unable to render one or more fields belonging to other recipients.');
        console.error(err);
      }
    }

    for (const field of orderedPageFields) {
      const fieldGroup = pageLayer.current.findOne(`#${field.id}`);

      if (fieldGroup?.name() === 'field-group') {
        fieldGroup.moveToTop();
      }
    }
  };

  const signField = async (fieldId: number, payload: TSignEnvelopeFieldValue, authOptions?: TRecipientActionAuth) => {
    try {
      const { inserted } = await signFieldInternal(fieldId, payload, authOptions);

      // ?: The two callbacks below are used within the embedding context
      if (inserted && onFieldSigned) {
        const value = payload.value ? JSON.stringify(payload.value) : undefined;
        const isBase64 = value ? isBase64Image(value) : undefined;

        onFieldSigned({ fieldId, value, isBase64 });
      }

      if (!inserted && onFieldUnsigned) {
        onFieldUnsigned({ fieldId });
      }
    } catch (err) {
      console.error(err);

      analytics.captureException(err, {
        source: 'signing',
        location: 'sign_field',
        fieldType: payload.type,
        recipientId: recipient.id,
        envelopeId: envelope.id,
      });

      toast({
        title: t`Error`,
        description: t`An error occurred while signing the field.`,
        variant: 'destructive',
      });

      throw err;
    }
  };

  // Direct templates are signed without being sent, so their contents are not
  // imprinted in the PDF yet and must still be rendered.
  const renderContents = () => {
    if (!pageLayer.current || areContentsImprinted(envelope.status)) {
      return;
    }

    try {
      renderStaticContents({
        contents: envelope.contents.filter(
          (content) => content.contentMeta.page === pageNumber && content.envelopeItemId === currentEnvelopeItem?.id,
        ),
        pageLayer: pageLayer.current,
        pageWidth: unscaledViewport.width,
        pageHeight: unscaledViewport.height,
        scale,
        mode: 'sign',
        images: contentImages.images,
      });
    } catch (err) {
      console.error(err);
      setRenderError(true);
    }
  };

  /**
   * Initialize the Konva page canvas and all fields and interactions.
   */
  const createPageCanvas = (currentStage: Konva.Stage, currentPageLayer: Konva.Layer) => {
    renderContents();
    renderFields();
    currentPageLayer.batchDraw();
  };

  /**
   * Render fields when they are changed or inserted.
   */
  useEffect(() => {
    if (!pageLayer.current || !stage.current) {
      return;
    }

    // When the pending-field tooltip toggles, all unsigned required fields need to
    // be re-rendered so their stroke color updates (green <-> orange). Field-level
    // properties like `inserted` and `customText` haven't changed, so the cache
    // would otherwise skip them — clear it to force a fresh render.
    if (prevShowPendingFieldTooltip.current !== showPendingFieldTooltip) {
      cachedRenderFields.current.clear();
      prevShowPendingFieldTooltip.current = showPendingFieldTooltip;
    }

    renderFields();

    pageLayer.current.batchDraw();
  }, [localPageFields, showPendingFieldTooltip]);

  /**
   * Hide the Konva field content while the HTML overlay is editing it so the
   * typed value is not doubled underneath the input. Also force a re-render so
   * required fields pick up the editing accent ring.
   */
  useEffect(() => {
    if (!pageLayer.current) {
      return;
    }

    const previousActiveInlineFieldId = previousActiveInlineFieldIdRef.current;
    previousActiveInlineFieldIdRef.current = activeInlineFieldId;

    const fieldIdsToRefresh = [previousActiveInlineFieldId, activeInlineFieldId].filter(
      (fieldId): fieldId is number => fieldId != null,
    );

    if (fieldIdsToRefresh.length > 0) {
      const fieldCanvasStyleCache = createFieldCanvasStyleCache();

      for (const fieldId of fieldIdsToRefresh) {
        cachedRenderFields.current.delete(fieldId);
        const field = localPageFields.find((pageField) => pageField.id === fieldId);

        if (field) {
          renderFieldOnLayer(field, fieldCanvasStyleCache);
          cachedRenderFields.current.set(fieldId, field);
        }
      }

      pageLayer.current.batchDraw();
    }

    if (!activeInlineFieldId) {
      return;
    }

    const fieldGroup = pageLayer.current.findOne(`#${activeInlineFieldId}`) as Konva.Group | undefined;

    if (!fieldGroup) {
      return;
    }

    const fieldText = fieldGroup.findOne('.field-text');
    const wasListening = fieldGroup.listening();
    const wasTextVisible = fieldText?.visible() ?? true;

    fieldGroup.listening(false);
    fieldText?.visible(false);
    pageLayer.current.batchDraw();

    return () => {
      fieldGroup.listening(wasListening);
      fieldText?.visible(wasTextVisible);
      pageLayer.current?.batchDraw();
    };
  }, [activeInlineFieldId, localPageFields]);

  /**
   * Rerender the whole page if the selected assistant recipient changes.
   */
  useEffect(() => {
    if (!pageLayer.current || !stage.current) {
      return;
    }

    setActiveInlineFieldId(null);

    // Rerender the whole page.
    pageLayer.current.destroyChildren();
    cachedRenderFields.current.clear();

    renderContents();
    renderFields();

    pageLayer.current.batchDraw();
  }, [selectedAssistantRecipient]);

  const activeInlineField = useMemo(() => {
    if (!activeInlineFieldId) {
      return null;
    }

    return localPageFields.find((field) => field.id === activeInlineFieldId) ?? null;
  }, [activeInlineFieldId, localPageFields]);

  const activeInlineFieldMeta = useMemo(() => {
    if (!activeInlineField) {
      return null;
    }

    if (activeInlineField.type === FieldType.TEXT) {
      const parsed = ZTextFieldMeta.safeParse(activeInlineField.fieldMeta);
      return parsed.success ? parsed.data : null;
    }

    if (activeInlineField.type === FieldType.NUMBER) {
      const parsed = ZNumberFieldMeta.safeParse(activeInlineField.fieldMeta);
      return parsed.success ? parsed.data : null;
    }

    if (activeInlineField.type === FieldType.DROPDOWN) {
      const parsed = ZDropdownFieldMeta.safeParse(activeInlineField.fieldMeta);
      return parsed.success ? parsed.data : null;
    }

    if (activeInlineField.type === FieldType.DATE) {
      const parsed = ZDateFieldMeta.safeParse(activeInlineField.fieldMeta);
      return parsed.success ? parsed.data : null;
    }

    return null;
  }, [activeInlineField]);

  const handleInlineFieldCommit = async (fieldId: number, value: string | null) => {
    const fieldToCommit = localPageFields.find((f) => f.id === fieldId);

    if (!fieldToCommit || !isInlineSignableFieldType(fieldToCommit.type)) {
      return;
    }

    const fieldGroup = pageLayer.current?.findOne(`#${fieldToCommit.id}`) as Konva.Group | undefined;
    const fieldRect = fieldGroup?.findOne('.field-rect');
    const fieldWidth = fieldRect ? fieldRect.width() : (fieldGroup?.width() ?? 0);
    const fieldHeight = fieldRect ? fieldRect.height() : (fieldGroup?.height() ?? 0);

    const loadingSpinnerGroup = createSpinner({
      fieldWidth,
      fieldHeight,
    });

    fieldGroup?.add(loadingSpinnerGroup);

    try {
      await signField(fieldToCommit.id, { type: fieldToCommit.type, value });

      // Only close the field if the user hasn't already clicked into a different field
      // while this commit was processing in the background.
      setActiveInlineFieldIdRef.current((current) => (current === fieldId ? null : current));
    } finally {
      loadingSpinnerGroup.destroy();
    }
  };

  const isInlineTextOrNumber =
    activeInlineField?.type === FieldType.TEXT || activeInlineField?.type === FieldType.NUMBER;
  const isInlineDropdown = activeInlineField?.type === FieldType.DROPDOWN;
  const isInlineDate = activeInlineField?.type === FieldType.DATE;

  if (!currentEnvelopeItem) {
    return null;
  }

  return (
    <>
      {showPendingFieldTooltip &&
        recipientFieldsRemaining.length > 0 &&
        recipientFieldsRemaining[0]?.envelopeItemId === currentEnvelopeItem?.id &&
        recipientFieldsRemaining[0]?.page === pageNumber &&
        recipientFieldsRemaining[0]?.id !== activeInlineFieldId && (
          <EnvelopeFieldToolTip
            key={recipientFieldsRemaining[0].id}
            field={recipientFieldsRemaining[0]}
            color="warning"
          >
            <Trans>Click to insert field</Trans>
          </EnvelopeFieldToolTip>
        )}

      {localPageOtherRecipientFields.map((field) => (
        <EnvelopeRecipientFieldTooltip
          key={field.id}
          field={field}
          showFieldStatus={true}
          showRecipientTooltip={true}
        />
      ))}

      {activeInlineField && isInlineTextOrNumber && (
        <InlineFieldOverlay
          key={activeInlineField.id}
          field={{
            ...activeInlineField,
            fieldMeta: activeInlineFieldMeta as TTextFieldMeta | TNumberFieldMeta | null,
          }}
          scale={scale}
          onCommit={(value) => handleInlineFieldCommit(activeInlineField.id, value)}
          onCancel={() => setActiveInlineFieldId(null)}
        />
      )}

      {activeInlineField && isInlineDropdown && (
        <InlineDropdownOverlay
          key={activeInlineField.id}
          field={{
            ...activeInlineField,
            fieldMeta: activeInlineFieldMeta as TDropdownFieldMeta | null,
          }}
          onCommit={(value) => handleInlineFieldCommit(activeInlineField.id, value)}
          onCancel={() => setActiveInlineFieldId(null)}
        />
      )}

      {activeInlineField && isInlineDate && (
        <InlineDateOverlay
          key={activeInlineField.id}
          field={{
            ...activeInlineField,
            fieldMeta: activeInlineFieldMeta as TDateFieldMeta | null,
          }}
          dateFormat={envelope.documentMeta.dateFormat ?? undefined}
          onCommit={(value) => handleInlineFieldCommit(activeInlineField.id, value)}
          onCancel={() => setActiveInlineFieldId(null)}
        />
      )}

      {/* The element Konva will inject it's canvas into. */}
      <div className="konva-container absolute inset-0 z-10 w-full" ref={konvaContainer}></div>
    </>
  );
};
