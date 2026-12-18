/**
 * Reach International Mobile — Reusable My Documents Section
 *
 * Shared between Profile Overview (/(app)/profile) and My Documents (/(app)/profile/documents).
 * Implements Phase 7 zero-hop signed reads & server-gated staging uploads:
 * - Zero direct client writes to protected `user_files` bucket (routes through
 *   POST /api/documents/upload-url -> PUT doc_staging -> POST /api/documents/replace)
 * - 45s TanStack Query cached thumbnails & metadata via useMobileMyDocuments()
 * - Verification status pills (Verified, Under Review, Rejected with reason, Action Needed)
 * - Dual Active vs Declined comparison gallery for rejected replacements + Dismiss notice action
 * - Camera / Gallery picker bottom sheet with adaptive compression
 * - Full-screen viewer modal via direct on-demand signed URL
 * - Zero raw typography in StyleSheet.create; min 44px touch targets
 */

import React, { useState } from 'react';
import {
  View,
  StyleSheet,
  Image,
  ActivityIndicator,
  Modal,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  useTheme,
  Text,
  useToast,
} from '../ui';
import { Pressable } from '../ui/touch/Pressable';
import {
  Building,
  CreditCard,
  FileCheck,
  FileText,
  CheckCircle2,
  Clock,
  AlertTriangle,
  RefreshCw,
  Eye,
  Upload,
  ImageIcon,
  X,
  ShieldCheck,
} from '../ui/icon';
import {
  useMobileMyDocuments,
  type MobileMyDocumentItem,
} from '../../lib/hooks/useMobileMyDocuments';
import {
  pickMobileDocumentImage,
  UploadError,
} from '../../lib/utils/mobileImageCompression';
import {
  MobileDocumentViewerModal,
  type MobileViewerDoc,
} from './MobileDocumentViewerModal';
import { haptics } from '../../lib/haptics';
import { DOC_UPLOAD, sanitizeDatabaseError, type DocType } from '@reachinternational/utils';

const DOC_METADATA: Record<
  DocType,
  {
    label: string;
    description: string;
    icon: React.ComponentType<{ size?: number; color?: string }>;
  }
> = {
  bank_document: {
    label: 'Bank Account / Cheque',
    description: 'Cancelled cheque or passbook with IFSC and account number.',
    icon: Building,
  },
  aadhaar: {
    label: 'Aadhaar Card',
    description: 'Front & back with clear 12-digit Aadhaar UID.',
    icon: CreditCard,
  },
  driving_license: {
    label: 'Driving License',
    description: 'Valid RTO-issued driving license with clear validity date.',
    icon: FileCheck,
  },
};

export interface MobileMyDocumentsSectionProps {
  /** Renders 2-column responsive layout on tablet/desktop screens when true. */
  isWide?: boolean;
  /** 'embedded' matches Profile section header + Manage link; 'standalone' shows security banner. */
  variant?: 'embedded' | 'standalone';
  /** Optional handler to navigate to the dedicated My Documents screen. */
  onPressManage?: () => void;
}

export function MobileMyDocumentsSection({
  isWide = false,
  variant = 'standalone',
  onPressManage,
}: MobileMyDocumentsSectionProps) {
  const insets = useSafeAreaInsets();
  const { theme, isDark } = useTheme();
  const { toast } = useToast();

  const {
    documents,
    isLoading,
    isError,
    error,
    refetch,
    getFullImageUrl,
    replaceDocument,
    acknowledgeRejectedReplacement,
  } = useMobileMyDocuments();

  // Full-screen viewer state
  const [activeDoc, setActiveDoc] = useState<MobileViewerDoc | null>(null);
  const [openingDocCode, setOpeningDocCode] = useState<string | null>(null);
  const [acknowledgingDocCode, setAcknowledgingDocCode] = useState<string | null>(null);

  // Picker selection sheet state
  const [selectedDocTypeForReplace, setSelectedDocTypeForReplace] = useState<DocType | null>(null);
  const [processingDocCode, setProcessingDocCode] = useState<string | null>(null);

  const handleAcknowledge = async (changeRequestId: string, docType: DocType) => {
    try {
      haptics.select();
      setAcknowledgingDocCode(docType);
      await acknowledgeRejectedReplacement({ changeRequestId, docType });
      haptics.confirm();
      toast('success', 'Rejection Acknowledged', 'The rejected replacement document has been removed.');
    } catch (err: unknown) {
      haptics.reject();
      console.error('[MobileMyDocumentsSection] Acknowledge error:', err);
      toast(
        'error',
        'Acknowledgment Failed',
        sanitizeDatabaseError(err, 'Failed to acknowledge rejected document.').message
      );
    } finally {
      setAcknowledgingDocCode(null);
    }
  };

  const handleOpenFullImage = async (doc: MobileMyDocumentItem, label: string) => {
    try {
      haptics.select();
      setOpeningDocCode(doc.document_type_code);
      const fullUrl = await getFullImageUrl(doc.storage_path, doc);
      setActiveDoc({
        id: doc.id,
        title: label,
        url: fullUrl,
        mimeType: doc.mime_type || 'image/jpeg',
        fileSizeBytes: doc.file_size_bytes,
        fileName: doc.file_name,
      });
    } catch (err: unknown) {
      haptics.reject();
      toast(
        'error',
        'Failed to Load Document',
        sanitizeDatabaseError(err, 'Could not generate secure view URL.').message
      );
    } finally {
      setOpeningDocCode(null);
    }
  };

  const handlePickAndReplace = async (source: 'camera' | 'gallery') => {
    const docType = selectedDocTypeForReplace;
    setSelectedDocTypeForReplace(null);
    if (!docType) return;

    try {
      haptics.select();
      const asset = await pickMobileDocumentImage(source);
      if (!asset) return;

      setProcessingDocCode(docType);
      const res = await replaceDocument({ docType, uri: asset.uri });

      if (res.approvedImmediately) {
        haptics.confirm();
        toast('success', 'Document Updated', 'Your document has been verified and updated.');
      } else {
        haptics.confirm();
        toast(
          'success',
          'Document Submitted',
          'Your document is under administrator review.'
        );
      }
    } catch (err: unknown) {
      haptics.reject();
      console.error('[MobileMyDocumentsSection] Upload/Replacement error:', err);
      const friendlyMessage =
        err instanceof UploadError
          ? err.userMessage
          : sanitizeDatabaseError(err, 'Failed to upload document.').message;
      toast('error', 'Upload Failed', friendlyMessage);
    } finally {
      setProcessingDocCode(null);
    }
  };

  const docsMap = new Map<string, MobileMyDocumentItem>();
  for (const doc of documents) {
    docsMap.set(doc.document_type_code, doc);
  }

  return (
    <View style={styles.sectionRoot}>
      {/* Embedded Header (Profile Screen) */}
      {variant === 'embedded' && (
        <View style={styles.embeddedHeader}>
          <View style={styles.embeddedHeaderRow}>
            <View style={styles.embeddedTitleRow}>
              <ShieldCheck size={15} color={isDark ? '#38bdf8' : '#0284c7'} />
              <Text
                variant="micro"
                weight="bold"
                style={[styles.sectionTitle, { color: theme.colors.mute }]}
              >
                IDENTITY & BANKING DOCUMENTS
              </Text>
            </View>
            {onPressManage && (
              <Pressable
                onPress={onPressManage}
                hitSlopToMin48
                style={styles.manageBtn}
                accessibilityLabel="Open My Documents screen"
              >
                <Text variant="caption" weight="semibold" style={{ color: theme.colors.link }}>
                  Manage
                </Text>
              </Pressable>
            )}
          </View>
          <Text variant="micro" style={{ color: theme.colors.mute }}>
            Verified documents and replacement uploads are encrypted and reviewed by administrators.
          </Text>
        </View>
      )}

      {/* Standalone Info Banner (My Documents Screen) */}
      {variant === 'standalone' && (
        <View
          style={[
            styles.bannerCard,
            {
              backgroundColor: theme.colors.canvasElevated,
              borderColor: theme.colors.hairline,
            },
          ]}
        >
          <View style={styles.bannerIconRow}>
            <View
              style={[
                styles.iconBadge,
                {
                  backgroundColor: isDark ? '#082f49' : '#e0f2fe',
                  borderColor: isDark ? '#0369a1' : '#bae6fd',
                },
              ]}
            >
              <ShieldCheck size={20} color={isDark ? '#38bdf8' : '#0284c7'} />
            </View>
            <View style={styles.bannerTextCol}>
              <Text variant="caption" weight="bold" style={{ color: theme.colors.ink }}>
                Encrypted Identity Storage
              </Text>
              <Text variant="micro" style={{ color: theme.colors.mute, marginTop: 2 }}>
                Documents are transferred with end-to-end encryption directly to storage.
              </Text>
            </View>
          </View>
        </View>
      )}

      {/* Loading Indicator */}
      {isLoading && (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={theme.colors.link} />
          <Text variant="caption" style={{ color: theme.colors.mute, marginTop: 8 }}>
            Loading documents...
          </Text>
        </View>
      )}

      {/* Error State with Retry */}
      {!isLoading && isError && (
        <View
          style={[
            styles.errorContainer,
            {
              backgroundColor: isDark ? '#271012' : '#fef2f2',
              borderColor: isDark ? '#5c1d24' : '#fecaca',
            },
          ]}
        >
          <AlertTriangle size={24} color={isDark ? '#fca5a5' : '#b91c1c'} />
          <Text variant="caption" weight="bold" style={{ color: theme.colors.ink, marginTop: 8 }}>
            Failed to load documents
          </Text>
          <Text
            variant="micro"
            style={{ color: theme.colors.mute, textAlign: 'center', marginTop: 4 }}
          >
            {sanitizeDatabaseError(error, 'An error occurred while loading your documents.').message}
          </Text>
          <Pressable
            onPress={() => {
              haptics.select();
              refetch();
            }}
            style={[
              styles.retryButton,
              {
                backgroundColor: theme.colors.ink,
              },
            ]}
            accessibilityLabel="Retry loading documents"
          >
            <RefreshCw size={14} color={theme.colors.canvas} />
            <Text
              variant="caption"
              weight="semibold"
              style={{ color: theme.colors.canvas, marginLeft: 6 }}
            >
              Retry
            </Text>
          </Pressable>
        </View>
      )}

      {/* Document Cards */}
      {!isLoading && !isError && (
        <View style={[styles.docGrid, isWide && styles.docGridWide]}>
          {DOC_UPLOAD.docTypes.map((code) => {
            const meta = DOC_METADATA[code];
            const doc = docsMap.get(code);
            const isOpening = openingDocCode === code;
            const isProcessing = processingDocCode === code;
            const Icon = meta.icon;

            const status = doc?.verification_status;
            const hasPendingReplacement = Boolean(doc?.hasPendingReplacement);

            return (
              <View
                key={code}
                style={[
                  styles.docCard,
                  isWide && styles.docCardWide,
                  {
                    backgroundColor: variant === 'embedded' ? theme.colors.canvas : theme.colors.canvasElevated,
                    borderColor: theme.colors.hairline,
                  },
                ]}
              >
                {/* Header Row: Icon + Title + Single Status Badge Group */}
                <View style={styles.cardHeaderRow}>
                  <View style={styles.cardHeaderLeft}>
                    <View
                      style={[
                        styles.docTypeIconBox,
                        {
                          backgroundColor: isDark ? '#1e293b' : '#f1f5f9',
                          borderColor: theme.colors.hairline,
                        },
                      ]}
                    >
                      <Icon size={18} color={isDark ? '#38bdf8' : '#0284c7'} />
                    </View>
                    <View style={styles.docTypeTitleCol}>
                      <Text variant="caption" weight="bold" style={{ color: theme.colors.ink }}>
                        {meta.label}
                      </Text>
                      {!doc ? (
                        <Text variant="micro" style={{ color: theme.colors.mute, marginTop: 1 }}>
                          Not uploaded
                        </Text>
                      ) : hasPendingReplacement && status === 'verified' ? (
                        <Text
                          variant="micro"
                          style={{ color: isDark ? '#fde68a' : '#b45309', marginTop: 1 }}
                        >
                          Replacement under review
                        </Text>
                      ) : null}
                    </View>
                  </View>

                  {/* Verification Status Badges */}
                  <View style={styles.statusBadgesRow}>
                    {status === 'verified' && (
                      <View
                        style={[
                          styles.statusPill,
                          {
                            backgroundColor: isDark ? '#064e3b' : '#ecfdf5',
                            borderColor: isDark ? '#047857' : '#a7f3d0',
                          },
                        ]}
                      >
                        <CheckCircle2 size={12} color={isDark ? '#6ee7b7' : '#059669'} />
                        <Text
                          variant="micro"
                          weight="bold"
                          style={{ color: isDark ? '#6ee7b7' : '#059669', marginLeft: 4 }}
                        >
                          VERIFIED
                        </Text>
                      </View>
                    )}
                    {status === 'pending' && (
                      <View
                        style={[
                          styles.statusPill,
                          {
                            backgroundColor: isDark ? '#451a03' : '#fffbeb',
                            borderColor: isDark ? '#78350f' : '#fde68a',
                          },
                        ]}
                      >
                        <Clock size={12} color={isDark ? '#fde68a' : '#b45309'} />
                        <Text
                          variant="micro"
                          weight="bold"
                          style={{ color: isDark ? '#fde68a' : '#b45309', marginLeft: 4 }}
                        >
                          UNDER REVIEW
                        </Text>
                      </View>
                    )}
                    {status === 'rejected' && !doc?.hasRejectedReplacement && (
                      <View
                        style={[
                          styles.statusPill,
                          {
                            backgroundColor: isDark ? '#450a0a' : '#fef2f2',
                            borderColor: isDark ? '#991b1b' : '#fecaca',
                          },
                        ]}
                      >
                        <AlertTriangle size={12} color={isDark ? '#fca5a5' : '#b91c1c'} />
                        <Text
                          variant="micro"
                          weight="bold"
                          style={{ color: isDark ? '#fca5a5' : '#b91c1c', marginLeft: 4 }}
                        >
                          REJECTED
                        </Text>
                      </View>
                    )}
                    {doc?.hasRejectedReplacement && (
                      <View
                        style={[
                          styles.statusPill,
                          {
                            backgroundColor: isDark ? '#450a0a' : '#fef2f2',
                            borderColor: isDark ? '#991b1b' : '#fecaca',
                          },
                        ]}
                      >
                        <AlertTriangle size={12} color={isDark ? '#fca5a5' : '#b91c1c'} />
                        <Text
                          variant="micro"
                          weight="bold"
                          style={{ color: isDark ? '#fca5a5' : '#b91c1c', marginLeft: 4 }}
                        >
                          ACTION NEEDED
                        </Text>
                      </View>
                    )}
                  </View>
                </View>

                {/* Initial Upload Rejection Reason Alert (if active doc itself was rejected) */}
                {status === 'rejected' && !doc?.hasRejectedReplacement && doc?.rejection_reason && (
                  <View
                    style={[
                      styles.alertBox,
                      {
                        backgroundColor: isDark ? '#450a0a' : '#fef2f2',
                        borderColor: isDark ? '#991b1b' : '#fecaca',
                      },
                    ]}
                  >
                    <View style={styles.alertHeaderRow}>
                      <AlertTriangle size={14} color={isDark ? '#fca5a5' : '#b91c1c'} />
                      <Text
                        variant="micro"
                        weight="bold"
                        style={{ color: isDark ? '#fca5a5' : '#b91c1c', marginLeft: 4 }}
                      >
                        Rejection Reason:
                      </Text>
                    </View>
                    <Text
                      variant="micro"
                      style={{ color: isDark ? '#fecaca' : '#7f1d1d', marginTop: 3 }}
                    >
                      {doc.rejection_reason}
                    </Text>
                  </View>
                )}

                {/* Refined Rejection Callout for Document Replacement */}
                {doc?.hasRejectedReplacement && doc.rejectedReplacement && (
                  <View
                    style={[
                      styles.alertBox,
                      {
                        backgroundColor: isDark ? '#271012' : '#fef2f2',
                        borderColor: isDark ? '#5c1d24' : '#fecaca',
                        marginBottom: 4,
                      },
                    ]}
                  >
                    <View style={styles.rejectionCalloutHeader}>
                      <View style={styles.alertHeaderRow}>
                        <AlertTriangle size={14} color={isDark ? '#fca5a5' : '#b91c1c'} />
                        <Text
                          variant="micro"
                          weight="bold"
                          style={{ color: isDark ? '#fca5a5' : '#b91c1c', marginLeft: 4 }}
                        >
                          Replacement Declined:
                        </Text>
                      </View>
                      <Pressable
                        onPress={() => handleAcknowledge(doc.rejectedReplacement!.id, code)}
                        disabled={acknowledgingDocCode === code}
                        hitSlopToMin48
                        style={[
                          styles.dismissPill,
                          { borderColor: isDark ? '#5c1d24' : '#fecaca' },
                        ]}
                        accessibilityLabel="Dismiss rejection notice"
                      >
                        {acknowledgingDocCode === code ? (
                          <ActivityIndicator size="small" color={isDark ? '#fca5a5' : '#b91c1c'} />
                        ) : (
                          <View style={styles.dismissPillRow}>
                            <X size={10} color={isDark ? '#fca5a5' : '#b91c1c'} />
                            <Text variant="micro" weight="semibold" style={{ color: isDark ? '#fca5a5' : '#b91c1c' }}>
                              Dismiss
                            </Text>
                          </View>
                        )}
                      </Pressable>
                    </View>

                    <Text
                      variant="micro"
                      style={{ color: isDark ? '#fecaca' : '#7f1d1d', marginTop: 4 }}
                    >
                      {doc.rejectedReplacement.rejectionReason}
                    </Text>

                    <Text
                      variant="micro"
                      style={{ color: theme.colors.mute, marginTop: 4 }}
                    >
                      Your existing verified document remains active on file while you prepare a replacement.
                    </Text>
                  </View>
                )}

                {/* Document Preview Gallery */}
                {doc?.hasRejectedReplacement && doc.rejectedReplacement ? (
                  /* Dual Document Comparison Gallery (Active vs Rejected) */
                  <View style={styles.dualComparisonRow}>
                    {/* Tile 1: Current Active Document */}
                    <Pressable
                      style={[
                        styles.dualComparisonTile,
                        {
                          borderColor: isDark ? 'rgba(16,185,129,0.35)' : 'rgba(16,185,129,0.45)',
                          backgroundColor: variant === 'embedded' ? theme.colors.canvasElevated : theme.colors.canvas,
                        },
                      ]}
                      onPress={() => handleOpenFullImage(doc, `${meta.label} (Current Active)`)}
                      accessibilityLabel={`View active ${meta.label}`}
                      disabled={isOpening}
                    >
                      <View style={styles.tileHeaderRow}>
                        <View
                          style={[
                            styles.tileStatusPill,
                            {
                              backgroundColor: isDark ? '#064e3b' : '#ecfdf5',
                              borderColor: isDark ? '#047857' : '#a7f3d0',
                            },
                          ]}
                        >
                          <CheckCircle2 size={10} color={isDark ? '#6ee7b7' : '#059669'} />
                          <Text
                            variant="micro"
                            weight="bold"
                            style={{ color: isDark ? '#6ee7b7' : '#059669', marginLeft: 3 }}
                          >
                            ACTIVE
                          </Text>
                        </View>
                        <Text variant="micro" style={{ color: theme.colors.mute }}>
                          On file
                        </Text>
                      </View>

                      <View
                        style={[
                          styles.dualThumbBox,
                          { backgroundColor: isDark ? '#1c1917' : '#f5f5f4' },
                        ]}
                      >
                        {doc.thumbSignedUrl ? (
                          <Image
                            source={{ uri: doc.thumbSignedUrl }}
                            style={styles.thumbImage}
                            resizeMode="cover"
                          />
                        ) : (
                          <View style={styles.noThumbPlaceholder}>
                            <FileCheck size={20} color="#10b981" />
                            <Text variant="micro" style={{ color: '#10b981', marginTop: 2 }}>
                              Verified
                            </Text>
                          </View>
                        )}
                        <View style={styles.thumbHoverPill}>
                          <Eye size={10} color="#ffffff" />
                          <Text variant="micro" weight="bold" style={{ color: '#ffffff', marginLeft: 3 }}>
                            Active
                          </Text>
                        </View>
                      </View>

                      <Text
                        variant="micro"
                        weight="medium"
                        style={{ color: theme.colors.ink, textAlign: 'center' }}
                        numberOfLines={1}
                      >
                        Current Verified
                      </Text>
                    </Pressable>

                    {/* Tile 2: Rejected Replacement */}
                    <Pressable
                      style={[
                        styles.dualComparisonTile,
                        {
                          borderColor: isDark ? 'rgba(239,68,68,0.35)' : 'rgba(239,68,68,0.45)',
                          backgroundColor: variant === 'embedded' ? theme.colors.canvasElevated : theme.colors.canvas,
                        },
                      ]}
                      onPress={() => {
                        const previewUrl =
                          doc.rejectedReplacement?.signedUrl ||
                          doc.rejectedReplacement?.thumbSignedUrl;
                        if (!previewUrl) {
                          haptics.reject();
                          toast('error', 'Preview Unavailable', 'Could not load declined replacement image.');
                          return;
                        }
                        haptics.select();
                        setActiveDoc({
                          id: doc.rejectedReplacement!.id,
                          title: `${meta.label} (Declined Replacement)`,
                          url: previewUrl,
                          mimeType: 'image/jpeg',
                          fileSizeBytes: 0,
                          fileName: `${code}_declined.jpg`,
                        });
                      }}
                      accessibilityLabel={`View declined ${meta.label}`}
                    >
                      <View style={styles.tileHeaderRow}>
                        <View
                          style={[
                            styles.tileStatusPill,
                            {
                              backgroundColor: isDark ? '#450a0a' : '#fef2f2',
                              borderColor: isDark ? '#991b1b' : '#fecaca',
                            },
                          ]}
                        >
                          <X size={10} color={isDark ? '#fca5a5' : '#b91c1c'} />
                          <Text
                            variant="micro"
                            weight="bold"
                            style={{ color: isDark ? '#fca5a5' : '#b91c1c', marginLeft: 3 }}
                          >
                            REJECTED
                          </Text>
                        </View>
                        <Text variant="micro" style={{ color: isDark ? '#fca5a5' : '#b91c1c' }}>
                          Declined
                        </Text>
                      </View>

                      <View
                        style={[
                          styles.dualThumbBox,
                          { backgroundColor: isDark ? '#1c1917' : '#f5f5f4' },
                        ]}
                      >
                        {doc.rejectedReplacement.thumbSignedUrl ? (
                          <Image
                            source={{ uri: doc.rejectedReplacement.thumbSignedUrl }}
                            style={styles.thumbImage}
                            resizeMode="cover"
                          />
                        ) : (
                          <View style={styles.noThumbPlaceholder}>
                            <AlertTriangle size={20} color="#ef4444" />
                            <Text variant="micro" style={{ color: '#ef4444', marginTop: 2 }}>
                              Declined
                            </Text>
                          </View>
                        )}
                        <View style={styles.thumbHoverPill}>
                          <Eye size={10} color="#ffffff" />
                          <Text variant="micro" weight="bold" style={{ color: '#ffffff', marginLeft: 3 }}>
                            Rejected
                          </Text>
                        </View>
                      </View>

                      <Text
                        variant="micro"
                        weight="medium"
                        style={{ color: isDark ? '#fca5a5' : '#b91c1c', textAlign: 'center' }}
                        numberOfLines={1}
                      >
                        Declined Upload
                      </Text>
                    </Pressable>
                  </View>
                ) : doc ? (
                  /* Standard Single Thumbnail Preview Area */
                  <Pressable
                    style={[
                      styles.thumbContainer,
                      {
                        borderColor: theme.colors.hairline,
                        backgroundColor: variant === 'embedded' ? theme.colors.canvasElevated : theme.colors.canvas,
                      },
                    ]}
                    onPress={() => handleOpenFullImage(doc, meta.label)}
                    accessibilityLabel={`Preview ${meta.label}`}
                    disabled={isOpening}
                  >
                    {doc.thumbSignedUrl ? (
                      <Image
                        source={{ uri: doc.thumbSignedUrl }}
                        style={styles.thumbImage}
                        resizeMode="cover"
                      />
                    ) : (
                      <View style={styles.noThumbPlaceholder}>
                        <FileText size={24} color={theme.colors.mute} />
                        <Text variant="micro" style={{ color: theme.colors.mute, marginTop: 4 }}>
                          Direct preview available
                        </Text>
                      </View>
                    )}

                    <View style={styles.thumbHoverPill}>
                      {isOpening ? (
                        <ActivityIndicator size="small" color="#ffffff" />
                      ) : (
                        <>
                          <Eye size={12} color="#ffffff" />
                          <Text
                            variant="micro"
                            weight="bold"
                            style={{ color: '#ffffff', marginLeft: 4 }}
                          >
                            View Full
                          </Text>
                        </>
                      )}
                    </View>
                  </Pressable>
                ) : (
                  <View
                    style={[
                      styles.emptyThumbBox,
                      {
                        borderColor: theme.colors.hairline,
                        backgroundColor: variant === 'embedded' ? theme.colors.canvasElevated : theme.colors.canvas,
                      },
                    ]}
                  >
                    <FileText size={24} color={theme.colors.mute} />
                    <Text variant="caption" weight="medium" style={{ color: theme.colors.mute, marginTop: 4 }}>
                      No document uploaded
                    </Text>
                  </View>
                )}

                {/* Card Action: Upload / Replace */}
                <View style={[styles.cardActionsRow, { borderTopColor: theme.colors.hairline }]}>
                  {doc ? (
                    <Pressable
                      style={[
                        styles.actionButton,
                        {
                          backgroundColor: doc.hasRejectedReplacement
                            ? (theme.colors.link || '#0284c7')
                            : (variant === 'embedded' ? theme.colors.canvasElevated : theme.colors.canvas),
                          borderColor: doc.hasRejectedReplacement ? 'transparent' : theme.colors.hairline,
                        },
                      ]}
                      onPress={() => {
                        haptics.select();
                        setSelectedDocTypeForReplace(code);
                      }}
                      disabled={isProcessing}
                      accessibilityLabel={
                        doc.hasRejectedReplacement
                          ? `Upload new replacement for ${meta.label}`
                          : hasPendingReplacement
                            ? `Change image for ${meta.label}`
                            : `Replace ${meta.label}`
                      }
                    >
                      {isProcessing ? (
                        <>
                          <ActivityIndicator
                            size="small"
                            color={doc.hasRejectedReplacement ? '#ffffff' : theme.colors.link}
                          />
                          <Text
                            variant="caption"
                            weight="semibold"
                            style={{
                              color: doc.hasRejectedReplacement ? '#ffffff' : theme.colors.ink,
                              marginLeft: 6,
                            }}
                          >
                            Uploading...
                          </Text>
                        </>
                      ) : (
                        <>
                          {doc.hasRejectedReplacement ? (
                            <Upload size={14} color="#ffffff" />
                          ) : (
                            <RefreshCw size={14} color={isDark ? '#38bdf8' : '#0284c7'} />
                          )}
                          <Text
                            variant="caption"
                            weight="semibold"
                            style={{
                              color: doc.hasRejectedReplacement ? '#ffffff' : theme.colors.ink,
                              marginLeft: 6,
                            }}
                          >
                            {doc.hasRejectedReplacement
                              ? 'Upload New Replacement'
                              : hasPendingReplacement
                                ? 'Change Image'
                                : 'Replace'}
                          </Text>
                        </>
                      )}
                    </Pressable>
                  ) : (
                    <Pressable
                      style={[
                        styles.fullUploadButton,
                        {
                          backgroundColor: theme.colors.link,
                        },
                      ]}
                      onPress={() => {
                        haptics.select();
                        setSelectedDocTypeForReplace(code);
                      }}
                      disabled={isProcessing}
                      accessibilityLabel={`Upload ${meta.label}`}
                    >
                      {isProcessing ? (
                        <>
                          <ActivityIndicator size="small" color="#ffffff" />
                          <Text
                            variant="caption"
                            weight="bold"
                            style={{ color: '#ffffff', marginLeft: 6 }}
                          >
                            Uploading...
                          </Text>
                        </>
                      ) : (
                        <>
                          <Upload size={14} color="#ffffff" />
                          <Text
                            variant="caption"
                            weight="bold"
                            style={{ color: '#ffffff', marginLeft: 6 }}
                          >
                            Upload Photo
                          </Text>
                        </>
                      )}
                    </Pressable>
                  )}

                  {/* Secondary Dismiss Notice Button */}
                  {doc?.hasRejectedReplacement && doc.rejectedReplacement && (
                    <Pressable
                      style={styles.secondaryAckButton}
                      onPress={() => handleAcknowledge(doc.rejectedReplacement!.id, code)}
                      disabled={acknowledgingDocCode === code}
                      hitSlopToMin48
                      accessibilityLabel="Dismiss notice and keep current document"
                    >
                      {acknowledgingDocCode === code ? (
                        <ActivityIndicator size="small" color={theme.colors.mute} />
                      ) : (
                        <>
                          <CheckCircle2 size={12} color={theme.colors.mute} />
                          <Text variant="micro" weight="medium" style={{ color: theme.colors.mute }}>
                            Dismiss Notice & Keep Current
                          </Text>
                        </>
                      )}
                    </Pressable>
                  )}
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* Source Picker Modal (Camera vs Gallery) */}
      <Modal
        visible={Boolean(selectedDocTypeForReplace)}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedDocTypeForReplace(null)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setSelectedDocTypeForReplace(null)}
            accessibilityLabel="Close photo source sheet"
          />
          <View
            style={[
              styles.pickerSheet,
              {
                backgroundColor: theme.colors.canvasElevated,
                borderColor: theme.colors.hairline,
                paddingBottom: Math.max(20, insets.bottom + 12),
              },
            ]}
          >
            <View style={styles.sheetHeader}>
              <Text variant="body" weight="bold" style={{ color: theme.colors.ink }}>
                Select Photo Source
              </Text>
              <Pressable
                onPress={() => setSelectedDocTypeForReplace(null)}
                style={styles.closeBtn}
                hitSlopToMin48
                accessibilityLabel="Dismiss photo source dialog"
              >
                <X size={18} color={theme.colors.mute} />
              </Pressable>
            </View>

            <Text variant="caption" style={{ color: theme.colors.mute, marginBottom: 16 }}>
              Choose whether to capture a document photo with your camera or select an existing one.
            </Text>

            <View style={styles.sheetActionCol}>
              <Pressable
                style={[
                  styles.sheetButton,
                  {
                    backgroundColor: theme.colors.canvas,
                    borderColor: theme.colors.hairline,
                  },
                ]}
                onPress={() => handlePickAndReplace('camera')}
                accessibilityLabel="Take photo with camera"
              >
                <Upload size={18} color={theme.colors.link} />
                <Text
                  variant="caption"
                  weight="semibold"
                  style={{ color: theme.colors.ink, marginLeft: 10 }}
                >
                  Take Photo with Camera
                </Text>
              </Pressable>

              <Pressable
                style={[
                  styles.sheetButton,
                  {
                    backgroundColor: theme.colors.canvas,
                    borderColor: theme.colors.hairline,
                    marginTop: 10,
                  },
                ]}
                onPress={() => handlePickAndReplace('gallery')}
                accessibilityLabel="Choose from photo library"
              >
                <ImageIcon size={18} color={theme.colors.link} />
                <Text
                  variant="caption"
                  weight="semibold"
                  style={{ color: theme.colors.ink, marginLeft: 10 }}
                >
                  Choose from Photo Library
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Fullscreen Document Viewer Modal */}
      <MobileDocumentViewerModal
        document={activeDoc}
        onClose={() => setActiveDoc(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  sectionRoot: {
    gap: 14,
  },
  embeddedHeader: {
    gap: 4,
  },
  embeddedHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  embeddedTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  sectionTitle: {
    textTransform: 'uppercase',
  },
  manageBtn: {
    minHeight: 44,
    paddingHorizontal: 8,
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  bannerCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
  },
  bannerIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconBadge: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerTextCol: {
    flex: 1,
  },
  loadingContainer: {
    padding: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorContainer: {
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryButton: {
    minHeight: 44,
    marginTop: 14,
    paddingHorizontal: 18,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  docGrid: {
    gap: 14,
  },
  docGridWide: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    ...(Platform.OS === 'web'
      ? ({
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: 14,
        } as any)
      : {}),
  },
  docCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 14,
    justifyContent: 'space-between',
  },
  docCardWide: {
    ...(Platform.OS !== 'web' ? { width: '48.5%' } : {}),
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  docTypeIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  docTypeTitleCol: {
    flex: 1,
  },
  statusBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 20,
    borderWidth: 1,
  },
  alertBox: {
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  alertHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  rejectionCalloutHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  dismissPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  dismissPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  thumbContainer: {
    height: 140,
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  noThumbPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbHoverPill: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    backgroundColor: 'rgba(0,0,0,0.65)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    flexDirection: 'row',
    alignItems: 'center',
  },
  emptyThumbBox: {
    height: 100,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardActionsRow: {
    flexDirection: 'column',
    paddingTop: 12,
    borderTopWidth: 1,
    gap: 8,
  },
  actionButton: {
    width: '100%',
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullUploadButton: {
    width: '100%',
    minHeight: 44,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  pickerSheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderBottomWidth: 0,
    padding: 20,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  closeBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetActionCol: {
    marginBottom: 8,
  },
  sheetButton: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  dualComparisonRow: {
    flexDirection: 'row',
    gap: 10,
  },
  dualComparisonTile: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    padding: 8,
    gap: 6,
  },
  tileHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tileStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  dualThumbBox: {
    height: 84,
    borderRadius: 8,
    overflow: 'hidden',
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryAckButton: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    flexDirection: 'row',
    gap: 6,
  },
});
