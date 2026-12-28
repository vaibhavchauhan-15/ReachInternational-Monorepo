/**
 * ReachInternational Mobile — Assign Machine to Client Modal
 *
 * Responsive bottom-sheet (phone) / centered dialog (tablet) to deploy
 * one or more fleet machines directly to a client account & optional site.
 *
 * Adheres to monorepo mobile invariants:
 * - Minimum 44px touch targets (minHeight: 44 / hitSlopToMin48)
 * - Zero raw typography properties in StyleSheet.create (strictly <Text variant="...">)
 * - FlatList for machine list rendering (zero ScrollView + .map on unbounded lists)
 * - Lazy on-demand fetch via get_assignable_machines_slim RPC
 * - Vercel Geist design tokens & Light/Dark synchronization
 */

import React, { useState, useMemo, useCallback, useEffect } from 'react';
import {
  View,
  StyleSheet,
  FlatList,
  useWindowDimensions,
} from 'react-native';
import {
  AppModal,
  Text,
  useTheme,
  Button,
  SearchInput,
  SearchableSelect,
  Skeleton,
  ConfirmDialog,
  MotionCollapsible,
  useToast,
  Badge,
} from '../ui';
import { Pressable } from '../ui/touch/Pressable';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { filterItemsBySearch, formatSiteDropdownLabel } from '@reachinternational/utils';
import { haptics } from '../../lib/haptics';
import {
  Truck,
  X,
  Check,
  AlertTriangle,
  MapPin,
  RefreshCw,
} from '../ui/icon';
import {
  useAssignableMachinesForClient,
  useClientActiveSites,
  useClientDetailData,
  type AssignableMachineCandidateItem,
} from '../../lib/hooks/useClientDetailData';

export interface AssignClientMachineModalProps {
  visible: boolean;
  clientId: string;
  clientName: string;
  clientCode?: string;
  assignedMachineIds?: string[];
  onClose: () => void;
  onSuccess?: () => void;
}

type MachineScopeFilter = 'available' | 'all';

function extractMachineSearchFields(m: AssignableMachineCandidateItem) {
  return [m.machine_id, m.model, m.serial_number, m.client_name, m.status, m.health_status];
}

function getHealthBadgeInfo(healthStatus?: string | null): {
  label: string;
  status: 'error' | 'pending' | 'info' | 'active';
} | null {
  switch (healthStatus) {
    case 'breakdown':
      return { label: 'BREAKDOWN', status: 'error' };
    case 'under_maintenance':
      return { label: 'MAINTENANCE', status: 'pending' };
    case 'spare':
      return { label: 'SPARE', status: 'info' };
    default:
      return null;
  }
}

export const AssignClientMachineModal: React.FC<AssignClientMachineModalProps> = ({
  visible,
  clientId,
  clientName,
  clientCode,
  assignedMachineIds = [],
  onClose,
  onSuccess,
}) => {
  const { theme, isDark } = useTheme();
  const { toast } = useToast();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isTablet = windowWidth >= 641;

  const [scopeFilter, setScopeFilter] = useState<MachineScopeFilter>('available');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [siteId, setSiteId] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pendingTransferConfirm, setPendingTransferConfirm] = useState(false);

  const {
    data: machines = [],
    isLoading: isLoadingMachines,
    isError: isMachinesError,
    error: machinesError,
    refetch: refetchMachines,
  } = useAssignableMachinesForClient(visible);

  const { data: sites = [] } = useClientActiveSites(clientId, visible);

  const { assignMachinesToClient } = useClientDetailData(clientId, 'machines');

  const activeSites = useMemo(
    () => (sites || []).filter((s) => s.status === 'active' || !s.status),
    [sites]
  );

  const defaultSiteId = useMemo(() => {
    if (activeSites.length === 0) return '';
    if (activeSites.length === 1) return activeSites[0].id;
    const def = activeSites.find((s) => s.site_code?.endsWith('-S00'));
    return def?.id || '';
  }, [activeSites]);

  useEffect(() => {
    if (visible) {
      setScopeFilter('available');
      setSearchQuery('');
      setSelectedIds([]);
      setSiteId(defaultSiteId);
      setSubmitError(null);
      setPendingTransferConfirm(false);
      refetchMachines();
    }
  }, [visible, defaultSiteId, refetchMachines]);

  // Keep default site synced once sites query resolves
  useEffect(() => {
    if (visible && !siteId && defaultSiteId) {
      setSiteId(defaultSiteId);
    }
  }, [visible, siteId, defaultSiteId]);

  const alreadyAssignedSet = useMemo(
    () => new Set(assignedMachineIds),
    [assignedMachineIds]
  );

  const availableCount = useMemo(
    () =>
      machines.filter(
        (m) => !m.client_id && !alreadyAssignedSet.has(m.id)
      ).length,
    [machines, alreadyAssignedSet]
  );

  const scopedMachines = useMemo(() => {
    const base =
      scopeFilter === 'available'
        ? machines.filter((m) => !m.client_id && !alreadyAssignedSet.has(m.id))
        : machines;
    if (!searchQuery.trim()) return base;
    return filterItemsBySearch(base, searchQuery, extractMachineSearchFields);
  }, [machines, scopeFilter, searchQuery, alreadyAssignedSet]);

  const selectedMachineMap = useMemo(() => {
    const byId = new Map(machines.map((m) => [m.id, m]));
    return selectedIds
      .map((id) => byId.get(id))
      .filter((m): m is AssignableMachineCandidateItem => Boolean(m));
  }, [machines, selectedIds]);

  const transferMachines = useMemo(
    () =>
      selectedMachineMap.filter(
        (m) => Boolean(m.client_id) && m.client_id !== clientId
      ),
    [selectedMachineMap, clientId]
  );

  const siteOptions = useMemo(
    () => [
      { value: '', label: 'No specific site (Client-wide)' },
      ...activeSites.map((s) => ({
        value: s.id,
        label: formatSiteDropdownLabel(s as any),
        description: [s.street, s.city, s.district, s.state_name].filter(Boolean).join(', '),
      })),
    ],
    [activeSites]
  );

  const toggleMachine = useCallback(
    (machine: AssignableMachineCandidateItem) => {
      if (isSubmitting) return;
      if (machine.client_id === clientId || alreadyAssignedSet.has(machine.id)) return;
      haptics.select();
      setSubmitError(null);
      setSelectedIds((prev) =>
        prev.includes(machine.id)
          ? prev.filter((id) => id !== machine.id)
          : prev.length >= 50
          ? prev
          : [...prev, machine.id]
      );
    },
    [clientId, alreadyAssignedSet, isSubmitting]
  );

  const executeAssign = useCallback(async () => {
    if (selectedIds.length === 0 || !clientId || isSubmitting) return;
    try {
      setIsSubmitting(true);
      setSubmitError(null);
      const resolvedSiteId =
        activeSites.length === 1 ? activeSites[0].id : siteId || null;

      const assigned = await assignMachinesToClient({
        machineIds: selectedIds,
        siteId: resolvedSiteId,
      });

      const count = assigned.length || selectedIds.length;
      haptics.confirm();
      toast(
        'success',
        count === 1 ? 'Machine Assigned' : `${count} Machines Assigned`,
        count === 1
          ? `${assigned[0]?.machine_id || 'Machine'} deployed to ${clientName}.`
          : `${count} equipment units deployed to ${clientName}.`
      );
      setPendingTransferConfirm(false);
      onSuccess?.();
      onClose();
    } catch (err: any) {
      haptics.reject();
      const msg = err?.message || 'Unable to assign machine(s) to client.';
      setSubmitError(msg);
      toast('error', 'Assignment Failed', msg);
    } finally {
      setIsSubmitting(false);
    }
  }, [
    selectedIds,
    clientId,
    isSubmitting,
    activeSites,
    siteId,
    assignMachinesToClient,
    clientName,
    toast,
    onSuccess,
    onClose,
  ]);

  const handleSubmitPress = useCallback(() => {
    if (selectedIds.length === 0 || isSubmitting) return;
    if (transferMachines.length > 0) {
      haptics.select();
      setPendingTransferConfirm(true);
      return;
    }
    executeAssign();
  }, [selectedIds.length, isSubmitting, transferMachines.length, executeAssign]);

  const renderMachineItem = useCallback(
    ({ item }: { item: AssignableMachineCandidateItem }) => {
      const isAlreadyHere =
        item.client_id === clientId || alreadyAssignedSet.has(item.id);
      const isSelected = selectedIds.includes(item.id);
      const isAtOtherClient = Boolean(item.client_id) && item.client_id !== clientId;
      const healthInfo = getHealthBadgeInfo(item.health_status);

      return (
        <Pressable
          variant="card"
          hitSlopToMin48
          disabled={isAlreadyHere || isSubmitting}
          onPress={() => toggleMachine(item)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: isSelected || isAlreadyHere, disabled: isAlreadyHere }}
          accessibilityLabel={`Select machine ${item.machine_id} ${item.model}`}
          style={[
            styles.machineRow,
            {
              backgroundColor: isSelected
                ? isDark
                  ? 'rgba(2, 132, 199, 0.16)'
                  : '#f0f9ff'
                : theme.colors.canvasElevated,
              borderColor: isSelected ? theme.colors.primary : theme.colors.hairline,
              opacity: isAlreadyHere ? 0.55 : 1,
            },
          ]}
        >
          <View
            style={[
              styles.checkboxBox,
              {
                borderColor: isAlreadyHere
                  ? theme.colors.success
                  : isSelected
                  ? theme.colors.primary
                  : theme.colors.hairline,
                backgroundColor: isAlreadyHere
                  ? isDark
                    ? 'rgba(16, 185, 129, 0.18)'
                    : '#dcfce7'
                  : isSelected
                  ? theme.colors.primary
                  : 'transparent',
              },
            ]}
          >
            {(isSelected || isAlreadyHere) && (
              <Check
                size={13}
                color={isAlreadyHere ? theme.colors.success : '#ffffff'}
                strokeWidth={3}
              />
            )}
          </View>

          <View style={styles.machineInfoCol}>
            <View style={styles.machineTitleRow}>
              <Text variant="mono" weight="bold" style={{ color: theme.colors.primary }}>
                {item.machine_id}
              </Text>
              <Text
                variant="body"
                weight="semibold"
                style={{ color: theme.colors.ink, flexShrink: 1 }}
                numberOfLines={1}
              >
                {item.model || 'Equipment'}
              </Text>
              {healthInfo && (
                <Badge status={healthInfo.status} customLabel={healthInfo.label} />
              )}
            </View>

            <View style={styles.machineMetaRow}>
              <Text variant="mono" style={{ color: theme.colors.mute }} numberOfLines={1}>
                S/N: {item.serial_number || '—'}
              </Text>
              {isAtOtherClient && item.client_name ? (
                <Text
                  variant="caption"
                  weight="medium"
                  style={{ color: isDark ? '#fbbf24' : '#b45309', flexShrink: 1 }}
                  numberOfLines={1}
                >
                  • At {item.client_name}
                </Text>
              ) : null}
            </View>
          </View>

          <Badge
            status={isAlreadyHere ? 'active' : isAtOtherClient ? 'pending' : 'info'}
            customLabel={isAlreadyHere ? 'ASSIGNED' : isAtOtherClient ? 'RENTED' : 'AVAILABLE'}
          />
        </Pressable>
      );
    },
    [clientId, alreadyAssignedSet, selectedIds, isSubmitting, isDark, theme, toggleMachine]
  );

  if (!visible) return null;

  const listMaxHeight = Math.max(200, Math.min(340, Math.round(windowHeight * 0.36)));

  return (
    <>
      <AppModal
        visible={visible && !pendingTransferConfirm}
        onClose={isSubmitting ? () => {} : onClose}
        variant={isTablet ? 'center' : 'bottom'}
        panelStyle={
          isTablet
            ? {
                maxWidth: 620,
                width: '100%',
                alignSelf: 'center',
                borderRadius: radiusNumeric.lg,
                overflow: 'hidden',
              }
            : undefined
        }
      >
        {/* Header */}
        <View style={[styles.modalHeader, { borderBottomColor: theme.colors.hairline }]}>
          <View style={styles.headerLeftRow}>
            <View
              style={[
                styles.iconBox,
                {
                  backgroundColor: isDark ? 'rgba(2, 132, 199, 0.18)' : '#e0f2fe',
                  borderColor: isDark ? 'rgba(2, 132, 199, 0.4)' : '#bae6fd',
                },
              ]}
            >
              <Truck size={18} color={theme.colors.primary} />
            </View>
            <View style={styles.headerTextCol}>
              <Text variant="subheading" weight="bold" style={{ color: theme.colors.ink }} numberOfLines={1}>
                Assign Machine to Client
              </Text>
              <Text variant="caption" style={{ color: theme.colors.mute }} numberOfLines={1}>
                {clientName}
                {clientCode ? ` • ${clientCode}` : ''}
              </Text>
            </View>
          </View>

          <Pressable
            variant="buttonGhost"
            hitSlopToMin48
            disabled={isSubmitting}
            onPress={onClose}
            style={styles.closeBtn}
            accessibilityLabel="Close assign machine modal"
          >
            <X size={18} color={theme.colors.mute} />
          </Pressable>
        </View>

        <View style={styles.bodyContainer}>
          {/* Deployment Site Selector / Notice */}
          {activeSites.length > 1 ? (
            <View style={styles.siteSection}>
              <SearchableSelect
                label="Deployment Site"
                options={siteOptions}
                value={siteId}
                onChange={(val) => setSiteId(val || '')}
                placeholder="Select deployment site..."
                leftIcon={<MapPin size={15} color="#059669" />}
                disabled={isSubmitting}
                modalTitle="Select Deployment Site"
              />
            </View>
          ) : activeSites.length === 1 ? (
            <View
              style={[
                styles.singleSiteBanner,
                {
                  backgroundColor: theme.colors.canvas,
                  borderColor: theme.colors.hairline,
                },
              ]}
            >
              <MapPin size={14} color="#059669" />
              <Text variant="caption" style={{ color: theme.colors.ink, flex: 1 }} numberOfLines={1}>
                Site: <Text variant="caption" weight="bold" style={{ color: theme.colors.ink }}>{activeSites[0].site_name}</Text> ({activeSites[0].site_code})
              </Text>
            </View>
          ) : null}

          {/* Scope Toggle Pills */}
          <View style={styles.scopeRow}>
            <Pressable
              variant="chip"
              haptic="select"
              onPress={() => setScopeFilter('available')}
              style={[
                styles.scopeChip,
                {
                  backgroundColor:
                    scopeFilter === 'available' ? theme.colors.ink : theme.colors.canvas,
                  borderColor:
                    scopeFilter === 'available' ? theme.colors.ink : theme.colors.hairline,
                },
              ]}
            >
              <Text
                variant="caption"
                weight="semibold"
                style={{
                  color:
                    scopeFilter === 'available' ? theme.colors.canvas : theme.colors.mute,
                }}
              >
                Available ({availableCount})
              </Text>
            </Pressable>

            <Pressable
              variant="chip"
              haptic="select"
              onPress={() => setScopeFilter('all')}
              style={[
                styles.scopeChip,
                {
                  backgroundColor:
                    scopeFilter === 'all' ? theme.colors.ink : theme.colors.canvas,
                  borderColor:
                    scopeFilter === 'all' ? theme.colors.ink : theme.colors.hairline,
                },
              ]}
            >
              <Text
                variant="caption"
                weight="semibold"
                style={{
                  color: scopeFilter === 'all' ? theme.colors.canvas : theme.colors.mute,
                }}
              >
                All Fleet ({machines.length})
              </Text>
            </Pressable>
          </View>

          {/* Search Input */}
          <SearchInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            onClear={() => setSearchQuery('')}
            placeholder="Search machine ID, model, serial no..."
          />

          {/* Machine List */}
          <View
            style={[
              styles.listBox,
              {
                maxHeight: listMaxHeight,
                borderColor: theme.colors.hairline,
                backgroundColor: theme.colors.canvas,
              },
            ]}
          >
            {isLoadingMachines ? (
              <View style={styles.skeletonList} accessibilityState={{ busy: true }}>
                {[0, 1, 2, 3].map((idx) => (
                  <View
                    key={idx}
                    style={[
                      styles.skeletonRow,
                      { borderColor: theme.colors.hairline, backgroundColor: theme.colors.canvasElevated },
                    ]}
                  >
                    <Skeleton width={20} height={20} borderRadius={4} />
                    <View style={styles.skeletonTextCol}>
                      <Skeleton width="55%" height={14} borderRadius={4} />
                      <Skeleton width="38%" height={11} borderRadius={4} />
                    </View>
                    <Skeleton width={68} height={20} borderRadius={999} />
                  </View>
                ))}
              </View>
            ) : isMachinesError ? (
              <View style={styles.emptyBox}>
                <AlertTriangle size={24} color="#ef4444" />
                <Text variant="caption" style={{ color: '#ef4444', textAlign: 'center' }}>
                  {(machinesError as Error)?.message || 'Failed to load fleet machinery.'}
                </Text>
                <Button
                  variant="secondary"
                  label="Retry"
                  icon={<RefreshCw size={14} color={theme.colors.ink} />}
                  onPress={() => refetchMachines()}
                  style={styles.retryBtn}
                />
              </View>
            ) : scopedMachines.length === 0 ? (
              <View style={styles.emptyBox}>
                <Truck size={26} color={theme.colors.mute} />
                <Text variant="body" weight="semibold" style={{ color: theme.colors.ink, textAlign: 'center' }}>
                  {searchQuery
                    ? 'No Matching Machinery'
                    : scopeFilter === 'available'
                    ? 'No Available Machines'
                    : 'No Fleet Machines Found'}
                </Text>
                <Text variant="caption" style={{ color: theme.colors.mute, textAlign: 'center' }}>
                  {searchQuery
                    ? `No equipment units matched "${searchQuery}".`
                    : scopeFilter === 'available'
                    ? 'All machines are currently rented. Switch to All Fleet to transfer one.'
                    : 'No assignable machines found in the directory.'}
                </Text>
                {!searchQuery && scopeFilter === 'available' && machines.length > 0 && (
                  <Button
                    variant="secondary"
                    label="View All Fleet"
                    onPress={() => setScopeFilter('all')}
                    style={styles.retryBtn}
                  />
                )}
              </View>
            ) : (
              <FlatList
                data={scopedMachines}
                keyExtractor={(item) => item.id}
                renderItem={renderMachineItem}
                contentContainerStyle={styles.flatListContent}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={true}
              />
            )}
          </View>

          {/* Transfer Warning */}
          <MotionCollapsible expanded={transferMachines.length > 0}>
            <View
              style={[
                styles.warningBanner,
                {
                  backgroundColor: isDark ? 'rgba(245, 166, 35, 0.14)' : '#fffbeb',
                  borderColor: isDark ? 'rgba(245, 166, 35, 0.35)' : '#fde68a',
                },
              ]}
            >
              <AlertTriangle size={16} color={isDark ? '#fbbf24' : '#d97706'} />
              <View style={styles.warningTextCol}>
                <Text
                  variant="caption"
                  weight="bold"
                  style={{ color: isDark ? '#fde68a' : '#92400e' }}
                >
                  Transferring {transferMachines.length}{' '}
                  {transferMachines.length === 1 ? 'machine' : 'machines'} from existing client
                </Text>
                <Text
                  variant="micro"
                  style={{ color: isDark ? '#fcd34d' : '#b45309', marginTop: 2 }}
                >
                  {transferMachines
                    .slice(0, 2)
                    .map((m) => `${m.machine_id} (${m.client_name || 'Other Client'})`)
                    .join(', ')}
                  {transferMachines.length > 2 ? ` +${transferMachines.length - 2} more` : ''} will move to{' '}
                  {clientName}.
                </Text>
              </View>
            </View>
          </MotionCollapsible>

          {/* Submit Error */}
          <MotionCollapsible expanded={Boolean(submitError)}>
            <View
              style={[
                styles.warningBanner,
                {
                  backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#fef2f2',
                  borderColor: isDark ? 'rgba(239, 68, 68, 0.35)' : '#fecaca',
                },
              ]}
            >
              <AlertTriangle size={16} color="#ef4444" />
              <Text variant="caption" style={{ color: isDark ? '#fca5a5' : '#b91c1c', flex: 1 }}>
                {submitError}
              </Text>
            </View>
          </MotionCollapsible>
        </View>

        {/* Footer */}
        <View style={[styles.footerRow, { borderTopColor: theme.colors.hairline }]}>
          <Button
            variant="secondary"
            label="Cancel"
            onPress={onClose}
            disabled={isSubmitting}
            style={styles.footerBtn}
          />
          <Button
            variant="primary"
            label={
              selectedIds.length > 1
                ? `Assign ${selectedIds.length} Machines`
                : 'Assign Machine'
            }
            onPress={handleSubmitPress}
            disabled={selectedIds.length === 0 || isSubmitting}
            isLoading={isSubmitting}
            style={styles.footerBtn}
          />
        </View>
      </AppModal>

      <ConfirmDialog
        visible={pendingTransferConfirm}
        onClose={() => setPendingTransferConfirm(false)}
        onConfirm={executeAssign}
        title="Transfer Assigned Machinery?"
        message={
          transferMachines.length === 1
            ? `${transferMachines[0].machine_id} is currently assigned to ${transferMachines[0].client_name || 'another client'}. Confirming will move it to ${clientName}.`
            : `${transferMachines.length} selected machines are currently assigned to other clients. Confirming will transfer them to ${clientName}.`
        }
        confirmText="Transfer & Assign"
        cancelText="Back"
        variant="warning"
        isLoading={isSubmitting}
      />
    </>
  );
};

const styles = StyleSheet.create({
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacingNumeric.md,
    paddingVertical: spacingNumeric.sm + 2,
    borderBottomWidth: 1,
    gap: spacingNumeric.sm,
  },
  headerLeftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: spacingNumeric.sm,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextCol: {
    flex: 1,
  },
  closeBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bodyContainer: {
    padding: spacingNumeric.md,
    gap: spacingNumeric.sm + 2,
  },
  siteSection: {
    zIndex: 20,
  },
  singleSiteBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs + 2,
    paddingHorizontal: spacingNumeric.sm + 2,
    paddingVertical: spacingNumeric.xs + 2,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
  },
  scopeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs + 2,
  },
  scopeChip: {
    minHeight: 44,
    paddingHorizontal: spacingNumeric.md,
    borderRadius: radiusNumeric.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listBox: {
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    overflow: 'hidden',
  },
  flatListContent: {
    padding: spacingNumeric.xs + 2,
    gap: spacingNumeric.xs + 2,
  },
  machineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingHorizontal: spacingNumeric.sm + 2,
    paddingVertical: spacingNumeric.sm,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
    gap: spacingNumeric.sm,
  },
  checkboxBox: {
    width: 22,
    height: 22,
    borderRadius: radiusNumeric.xs,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  machineInfoCol: {
    flex: 1,
    gap: 2,
  },
  machineTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs + 2,
    flexWrap: 'wrap',
  },
  machineMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs + 2,
  },
  skeletonList: {
    padding: spacingNumeric.xs + 2,
    gap: spacingNumeric.xs + 2,
  },
  skeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacingNumeric.sm,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
    gap: spacingNumeric.sm,
  },
  skeletonTextCol: {
    flex: 1,
    gap: 6,
  },
  emptyBox: {
    padding: spacingNumeric.lg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacingNumeric.xs + 2,
  },
  retryBtn: {
    minHeight: 44,
    marginTop: spacingNumeric.xs,
  },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacingNumeric.xs + 2,
    padding: spacingNumeric.sm,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
  },
  warningTextCol: {
    flex: 1,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.sm,
    paddingHorizontal: spacingNumeric.md,
    paddingVertical: spacingNumeric.sm + 2,
    borderTopWidth: 1,
  },
  footerBtn: {
    flex: 1,
    minHeight: 44,
  },
});
