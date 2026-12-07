import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { spacingNumeric } from '@reachinternational/design-tokens';
import { useAuth } from '../../../lib/auth/useAuth';
import {
  useTheme,
  MobileHeader,
  ScrollArea,
  KPIGrid,
  KPICard,
  ActionGrid,
  PrimaryAction,
  SectionEyebrow,
  Card,
  Badge,
  Text,
  ErrorState,
  PermissionDeniedView,
  Skeleton,
  AppRefreshControl,
} from '../../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../../components/navigation';
import { Pressable } from '../../../components/ui/touch/Pressable';
import {
  Briefcase,
  CheckCircle2,
  FileText,
  Users,
  Plus,
  Clock,
  MapPin,
} from '../../../components/ui/icon';
import {
  useHiringSummary,
  useHiringJobsInfinite,
} from '../../../lib/hooks/useHiringData';
import { useScreenSync } from '../../../lib/offline';

const ALLOWED_HIRING_ROLES = ['super_admin', 'admin', 'hr', 'manager'];

export default function HiringHubScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const { role } = useAuth();
  const chrome = useCollapsibleScrollChrome({ hasSubtitle: true });

  const normalizedRole = (role || '').toLowerCase();
  const canViewHiring = ALLOWED_HIRING_ROLES.includes(normalizedRole);
  const canManageHiring = ['super_admin', 'admin', 'hr'].includes(normalizedRole);

  const {
    data: summary,
    isLoading: summaryLoading,
    isFetching: summaryFetching,
    error: summaryError,
    refetch: refetchSummary,
  } = useHiringSummary(canViewHiring);

  const {
    data: jobsData,
    isLoading: jobsLoading,
    refetch: refetchJobs,
  } = useHiringJobsInfinite({ status: 'all', enabled: canViewHiring });

  const recentJobs = useMemo(
    () => (jobsData?.pages || []).flatMap((p) => p.items).slice(0, 5),
    [jobsData]
  );

  const handleRefresh = async () => {
    await Promise.all([refetchSummary(), refetchJobs()]);
  };

  useScreenSync({ screen: 'hiring', onRefresh: handleRefresh });

  if (role && !canViewHiring) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader title="Hiring & Careers" showBack={true} backRoute="/dashboard" />
        <PermissionDeniedView
          featureName="Hiring & Recruitment"
          currentRole={role}
          requiredRoles={ALLOWED_HIRING_ROLES}
        />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title="Hiring & Careers"
          subtitle="Job Postings & Applications"
          showBack={true}
          backRoute="/dashboard"
          showQuickAccess={true}
        />
      </CollapsibleTopChrome>

      {summaryError && !summary ? (
        <View style={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <ErrorState error={summaryError} onRetry={handleRefresh} />
        </View>
      ) : (
        <ScrollArea
          chrome={chrome}
          contentContainerStyle={[
            styles.content,
            { paddingTop: chrome.topInset + spacingNumeric.md },
          ]}
          refreshControl={
            <AppRefreshControl
              refreshing={summaryFetching && !summaryLoading}
              onRefresh={handleRefresh}
              progressViewOffset={chrome.topInset}
            />
          }
        >
          <SectionEyebrow>Recruitment Overview</SectionEyebrow>
          {summaryLoading && !summary ? (
            <Skeleton height={140} />
          ) : (
            <KPIGrid columns={2}>
              <KPICard
                label="Published Roles"
                value={summary?.published ?? 0}
                subtitle={`${summary?.total_jobs ?? 0} total`}
                icon={Briefcase}
                variant="success"
                href="/hiring/jobs"
              />
              <KPICard
                label="Draft Postings"
                value={summary?.drafts ?? 0}
                icon={FileText}
                variant="default"
                href="/hiring/jobs?status=draft"
              />
              <KPICard
                label="Total Applications"
                value={summary?.applications ?? 0}
                subtitle={`${summary?.applications_7d ?? 0} in 7d`}
                icon={Users}
                variant="info"
                href={canManageHiring ? '/hiring/applications' : '/hiring/jobs'}
              />
              <KPICard
                label="New Candidates"
                value={summary?.new_applications ?? 0}
                icon={CheckCircle2}
                variant={(summary?.new_applications ?? 0) > 0 ? 'warning' : 'default'}
                href={canManageHiring ? '/hiring/applications' : '/hiring/jobs'}
              />
            </KPIGrid>
          )}

          <View style={styles.sectionGap}>
            <SectionEyebrow>Hiring Workspaces</SectionEyebrow>
          </View>
          <ActionGrid>
            <PrimaryAction
              title="Manage Job Postings"
              description="Browse requisitions, publish listings, and monitor openings"
              href="/hiring/jobs"
              icon={Briefcase}
              variant="primary"
              badgeText={`${summary?.published ?? 0} Live`}
            />
            {canManageHiring ? (
              <PrimaryAction
                title="Candidate Applications"
                description="Review applicants, shortlist resumes, and update pipeline stages"
                href="/hiring/applications"
                icon={Users}
                variant={(summary?.new_applications ?? 0) > 0 ? 'warning' : 'secondary'}
                badgeText={
                  (summary?.new_applications ?? 0) > 0
                    ? `${summary?.new_applications} New`
                    : undefined
                }
              />
            ) : null}
            {canManageHiring ? (
              <PrimaryAction
                title="Create New Job Posting"
                description="Author a new career opening for the public careers portal"
                href="/hiring/jobs/new"
                icon={Plus}
                variant="secondary"
              />
            ) : null}
          </ActionGrid>

          <View style={styles.sectionGap}>
            <SectionEyebrow>Recent Job Postings</SectionEyebrow>
          </View>
          {jobsLoading && recentJobs.length === 0 ? (
            <Skeleton height={110} />
          ) : recentJobs.length === 0 ? (
            <Card style={styles.emptyCard}>
              <Text variant="caption" style={{ color: theme.colors.mute }}>
                No job postings created yet.
              </Text>
            </Card>
          ) : (
            <View style={styles.recentList}>
              {recentJobs.map((job) => (
                <Pressable
                  key={job.id}
                  variant="card"
                  onPress={() => router.push(`/hiring/jobs/${job.id}` as any)}
                >
                  <Card style={styles.jobCard}>
                    <View style={styles.jobHeader}>
                      <Badge
                        status={job.status}
                        dot
                        size="sm"
                      />
                      <Text variant="mono" style={{ color: theme.colors.mute }}>
                        {job.job_code}
                      </Text>
                    </View>
                    <Text
                      variant="subheading"
                      weight="semibold"
                      numberOfLines={1}
                      style={{ color: theme.colors.ink, marginTop: spacingNumeric.xs }}
                    >
                      {job.title}
                    </Text>
                    <View style={styles.jobMeta}>
                      <MapPin size={13} color={theme.colors.mute} />
                      <Text variant="caption" style={{ color: theme.colors.mute }}>
                        {job.city} • {job.workplace_type.toUpperCase()}
                      </Text>
                      <Clock size={13} color={theme.colors.mute} />
                      <Text variant="caption" style={{ color: theme.colors.mute }}>
                        {job.application_count ?? 0} applicants
                      </Text>
                    </View>
                  </Card>
                </Pressable>
              ))}
            </View>
          )}
        </ScrollArea>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacingNumeric.md,
    paddingBottom: 120,
    maxWidth: 960,
    width: '100%',
    alignSelf: 'center',
  },
  sectionGap: {
    marginTop: spacingNumeric.md,
  },
  recentList: {
    gap: spacingNumeric.sm,
  },
  emptyCard: {
    padding: spacingNumeric.md,
    alignItems: 'center',
  },
  jobCard: {
    padding: spacingNumeric.md,
  },
  jobHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  jobMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
    flexWrap: 'wrap',
  },
});
