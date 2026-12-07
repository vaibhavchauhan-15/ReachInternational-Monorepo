import React from 'react';
import { View, StyleSheet } from 'react-native';
import { spacingNumeric } from '@reachinternational/design-tokens';
import {
  FileText,
  Clock,
  AlertCircle,
  Building2,
  Plus,
  Globe,
  CheckCircle2,
  Mail,
} from '../ui/icon';
import { KPICard, KPIGrid, ActionGrid, PrimaryAction, SectionEyebrow } from './shared';
import type {
  SalesDashboardSummary,
  MarketingDashboardSummary,
} from '../../lib/queries/dashboard';

export const SalesDashboardCard: React.FC<{ data: SalesDashboardSummary | null }> = ({ data }) => {
  const activeRfqs = data?.totalActiveRfqs ?? 0;
  const newRfqs = data?.newRfqs ?? 0;
  const overdueFollowUps = data?.overdueFollowUps ?? 0;
  const totalClients = data?.totalClients ?? 0;

  return (
    <View style={styles.container}>
      <SectionEyebrow>Sales Pipeline</SectionEyebrow>
      <KPIGrid columns={2}>
        <KPICard
          label="Active RFQs"
          value={activeRfqs}
          icon={FileText}
          variant="info"
          href="/admin/sales/rfq"
        />
        <KPICard
          label="New Requests"
          value={newRfqs}
          icon={Clock}
          variant={newRfqs > 0 ? 'warning' : 'default'}
          href="/admin/sales/rfq?status=new"
        />
        <KPICard
          label="Overdue Follow-ups"
          value={overdueFollowUps}
          icon={AlertCircle}
          variant={overdueFollowUps > 0 ? 'error' : 'default'}
          href="/admin/sales/rfq?status=overdue"
        />
        <KPICard
          label="Clients"
          value={totalClients}
          icon={Building2}
          variant="success"
          href="/clients"
        />
      </KPIGrid>

      <View style={styles.sectionGap}>
        <SectionEyebrow>Quick Actions</SectionEyebrow>
      </View>
      <ActionGrid>
        <PrimaryAction
          title="Quote Requests Queue"
          description="Review inbound leads, assign owners, and send quotations"
          href="/admin/sales/rfq"
          icon={FileText}
          variant="primary"
          badgeText={newRfqs > 0 ? `${newRfqs} New` : undefined}
        />
        <PrimaryAction
          title="New Manual RFQ"
          description="Log phone, WhatsApp, or walk-in customer quote request"
          href="/admin/sales/rfq/new"
          icon={Plus}
          variant="secondary"
        />
        <PrimaryAction
          title="RFQ Client Accounts"
          description="View corporate buyers and quote history"
          href="/admin/sales/rfq/clients"
          icon={Building2}
          variant="secondary"
        />
      </ActionGrid>
    </View>
  );
};

export const MarketingDashboardCard: React.FC<{ data: MarketingDashboardSummary | null }> = ({
  data,
}) => {
  const totalModels = data?.totalModels ?? 0;
  const publishedModels = data?.publishedModels ?? 0;
  const draftModels = data?.draftModels ?? 0;
  const newEnquiries = data?.newEnquiries ?? 0;

  return (
    <View style={styles.container}>
      <SectionEyebrow>Equipment Catalog & Enquiries</SectionEyebrow>
      <KPIGrid columns={2}>
        <KPICard
          label="Published Models"
          value={publishedModels}
          subtitle={`${totalModels} total`}
          icon={CheckCircle2}
          variant="success"
          href="/marketing/equipment"
        />
        <KPICard
          label="Draft Models"
          value={draftModels}
          icon={Globe}
          variant="default"
          href="/marketing/equipment?status=draft"
        />
        <KPICard
          label="New Enquiries"
          value={newEnquiries}
          subtitle={`${data?.totalEnquiries ?? 0} total`}
          icon={Mail}
          variant={newEnquiries > 0 ? 'warning' : 'info'}
          href="/marketing/equipment/enquiries"
        />
      </KPIGrid>

      <View style={styles.sectionGap}>
        <SectionEyebrow>Quick Actions</SectionEyebrow>
      </View>
      <ActionGrid>
        <PrimaryAction
          title="Equipment Fleet Catalog"
          description="Manage website models, specs, and publication status"
          href="/marketing/equipment"
          icon={Globe}
          variant="primary"
        />
        <PrimaryAction
          title="Equipment Enquiries"
          description="Track inbound hire and purchase leads from the website"
          href="/marketing/equipment/enquiries"
          icon={Mail}
          variant={newEnquiries > 0 ? 'warning' : 'secondary'}
          badgeText={newEnquiries > 0 ? `${newEnquiries} New` : undefined}
        />
        <PrimaryAction
          title="Add Equipment Model"
          description="Publish a new aerial platform or lift to the public catalog"
          href="/marketing/equipment/new"
          icon={Plus}
          variant="secondary"
        />
      </ActionGrid>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  sectionGap: {
    marginTop: spacingNumeric.md,
  },
});
