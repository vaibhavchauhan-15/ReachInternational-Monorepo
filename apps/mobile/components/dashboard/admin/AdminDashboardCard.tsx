import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { EmptyState } from '../../ui/EmptyState';
import { spacingNumeric } from '@reachinternational/design-tokens';
import type { AdminDashboardDTO } from '@reachinternational/types';
import {
  ActionGrid,
  SectionEyebrow,
  KPIGrid,
  KPICard,
  PrimaryAction,
} from '../shared';
import {
  Wrench,
  Users,
  Building2,
  CalendarCheck,
  Clock,
  FileSpreadsheet,
} from '../../ui/icon';

export interface AdminDashboardCardProps {
  data: AdminDashboardDTO | null;
}

export const AdminDashboardCard: React.FC<AdminDashboardCardProps> = ({ data }) => {
  const router = useRouter();

  const totalMachines = data?.totalMachines ?? 0;
  const activeUsers = data?.activeUsers ?? 0;
  const totalClients = data?.totalClients ?? 0;
  const activeAssignments = data?.activeAssignments ?? 0;
  const todayLogs = data?.todayLogs ?? 0;

  const hasNoOrgData = totalMachines === 0 && activeUsers === 0 && totalClients === 0;

  return (
    <View style={styles.container}>
      {/* Empty State when organization has no machines or users initialized */}
      {hasNoOrgData && (
        <View style={styles.section}>
          <EmptyState
            variant="empty"
            title="Organization Fleet & Users Empty"
            description="Platform setup in progress. Start by adding equipment or inviting team members."
            actionLabel="Manage Personnel"
            onAction={() => router.push('/users')}
            compact
          />
        </View>
      )}

      {/* Core Fleet & Organization KPIs */}
      <View style={styles.section}>
        <SectionEyebrow>Fleet &amp; Personnel Summary</SectionEyebrow>
        <KPIGrid columns={5}>
          <KPICard
            label="Total Machines"
            value={totalMachines}
            icon={Wrench}
            variant="info"
            href="/machines"
          />
          <KPICard
            label="Active Users"
            value={activeUsers}
            icon={Users}
            variant="default"
            href="/users"
          />
          <KPICard
            label="Clients"
            value={totalClients}
            icon={Building2}
            variant="default"
            href="/clients"
          />
          <KPICard
            label="Active Shifts"
            value={activeAssignments}
            icon={CalendarCheck}
            variant="warning"
            href="/operations"
          />
          <KPICard
            label="Logs Today"
            value={todayLogs}
            icon={Clock}
            variant={todayLogs > 0 ? 'success' : 'default'}
            href="/running-logs"
          />
        </KPIGrid>
      </View>

      {/* Quick Action Navigation */}
      <View style={styles.section}>
        <SectionEyebrow>Quick Management</SectionEyebrow>
        <ActionGrid columns={2}>
          <PrimaryAction
            title="Operations Hub & Running Logs"
            description="Review daily operator submissions, meter readings, and client worksites"
            href="/operations"
            icon={FileSpreadsheet}
            variant="primary"
          />
          <PrimaryAction
            title="Machinery Fleet & Maintenance"
            description="Configure machine assignments, track hours, and update equipment status"
            href="/machines"
            icon={Wrench}
            variant="secondary"
          />
        </ActionGrid>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: spacingNumeric.md,
  },
  section: {
    marginBottom: spacingNumeric.xs,
  },
});
