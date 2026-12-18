import React from 'react';
import { View, StyleSheet } from 'react-native';
import { spacingNumeric } from '@reachinternational/design-tokens';
import type { DashboardSeriesItem } from '@reachinternational/types';
import {
  FileText,
  Building2,
  Plus,
  Globe,
  Mail,
} from '../ui/icon';
import { ActionGrid, PrimaryAction, SectionEyebrow } from './shared';
import {
  AnalyticsCard,
  AnalyticsGrid,
  AnalyticsGridItem,
  CompositionDonutChart,
  HorizontalRankBarChart,
} from './charts';
import type {
  SalesDashboardSummary,
  MarketingDashboardSummary,
} from '../../lib/queries/dashboard';

export const SalesDashboardCard: React.FC<{ data: SalesDashboardSummary | null; isLoading?: boolean }> = React.memo(({ data, isLoading = false }) => {
  const activeRfqs = data?.totalActiveRfqs ?? 0;
  const newRfqs = data?.newRfqs ?? 0;
  const overdueFollowUps = data?.overdueFollowUps ?? 0;
  const totalClients = data?.totalClients ?? 0;
  const inProgressRfqs = Math.max(activeRfqs - newRfqs, 0);

  const rfqPipelineItems: DashboardSeriesItem[] = [
    { key: 'new', label: 'New Requests', value: newRfqs, tone: 'warning' },
    { key: 'in_progress', label: 'In Progress', value: inProgressRfqs, tone: 'info' },
    { key: 'overdue', label: 'Overdue Follow-ups', value: overdueFollowUps, tone: 'error' },
  ];

  const rfqBarItems: DashboardSeriesItem[] = [
    { key: 'active', label: 'Active RFQs', value: activeRfqs, tone: 'primary' },
    { key: 'new', label: 'New Requests', value: newRfqs, tone: 'warning' },
    { key: 'overdue', label: 'Overdue Follow-ups', value: overdueFollowUps, tone: 'error' },
    { key: 'clients', label: 'Active Clients', value: totalClients, tone: 'success' },
  ];

  return (
    <View style={styles.container}>
      <SectionEyebrow>Sales Pipeline Analytics</SectionEyebrow>
      <AnalyticsGrid>
        <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
          <AnalyticsCard
            title="RFQ Pipeline Composition"
            kpiValue={activeRfqs}
            kpiUnit="Active"
            href="/admin/sales/rfq"
            loading={isLoading && !data}
          >
            <CompositionDonutChart
              items={rfqPipelineItems}
              centerValue={activeRfqs}
              centerLabel="ACTIVE"
            />
          </AnalyticsCard>
        </AnalyticsGridItem>

        <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
          <AnalyticsCard
            title="RFQs vs Client Accounts"
            kpiValue={totalClients}
            kpiUnit="Clients"
            href="/clients"
            loading={isLoading && !data}
          >
            <HorizontalRankBarChart items={rfqBarItems} unit="" />
          </AnalyticsCard>
        </AnalyticsGridItem>
      </AnalyticsGrid>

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
});

export const MarketingDashboardCard: React.FC<{ data: MarketingDashboardSummary | null; isLoading?: boolean }> = React.memo(({
  data,
  isLoading = false,
}) => {
  const totalModels = data?.totalModels ?? 0;
  const publishedModels = data?.publishedModels ?? 0;
  const draftModels = data?.draftModels ?? 0;
  const totalEnquiries = data?.totalEnquiries ?? 0;
  const newEnquiries = data?.newEnquiries ?? 0;

  const catalogItems: DashboardSeriesItem[] = [
    { key: 'published', label: 'Published', value: publishedModels, tone: 'success' },
    { key: 'draft', label: 'Draft', value: draftModels, tone: 'neutral' },
  ];

  const enquiryItems: DashboardSeriesItem[] = [
    { key: 'new', label: 'New Enquiries', value: newEnquiries, tone: 'warning' },
    { key: 'total', label: 'Total Enquiries', value: totalEnquiries, tone: 'info' },
  ];

  return (
    <View style={styles.container}>
      <SectionEyebrow>Equipment Catalog &amp; Enquiries Analytics</SectionEyebrow>
      <AnalyticsGrid>
        <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
          <AnalyticsCard
            title="Published vs Draft Models"
            kpiValue={publishedModels}
            kpiUnit={`/ ${totalModels}`}
            href="/marketing/equipment"
            loading={isLoading && !data}
          >
            <CompositionDonutChart
              items={catalogItems}
              centerValue={totalModels}
              centerLabel="MODELS"
            />
          </AnalyticsCard>
        </AnalyticsGridItem>

        <AnalyticsGridItem desktopSpan={6} tabletSpan={1}>
          <AnalyticsCard
            title="Equipment Enquiries"
            kpiValue={newEnquiries}
            kpiUnit="New"
            href="/marketing/equipment/enquiries"
            loading={isLoading && !data}
          >
            <HorizontalRankBarChart items={enquiryItems} unit="" />
          </AnalyticsCard>
        </AnalyticsGridItem>
      </AnalyticsGrid>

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
});

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  sectionGap: {
    marginTop: spacingNumeric.md,
  },
});
