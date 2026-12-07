import React, { useEffect, useState } from 'react';
import { View, StyleSheet, ActivityIndicator } from 'react-native';
import { spacingNumeric } from '@reachinternational/design-tokens';
import type {
  JobPosting,
  JobStatus,
  JobEmploymentType,
  WorkplaceType,
  ExperienceLevel,
  SalaryPeriod,
} from '@reachinternational/types';
import {
  EMPLOYMENT_TYPES,
  WORKPLACE_TYPES,
  EXPERIENCE_LEVELS,
  SALARY_PERIODS,
  type JobPostingInput,
} from '@reachinternational/validation';
import { slugify } from '@reachinternational/utils';
import {
  useTheme,
  ScrollArea,
  Card,
  Input,
  Textarea,
  DropdownFilterSelector,
  Switch,
  Button,
  FormError,
  Text,
} from '../ui';
import {
  useHiringTaxonomy,
  useSaveJobMutation,
} from '../../lib/hooks/useHiringData';
import { useToast } from '../ui/overlay';
import { haptics } from '../../lib/haptics';
import type { CollapsibleScrollChrome } from '../navigation/ScrollChromeContext';

interface JobFormViewProps {
  existingJob?: JobPosting | null;
  actorId?: string;
  chrome?: CollapsibleScrollChrome;
  onSuccess: (jobId: string) => void;
  onCancel: () => void;
}

function splitLines(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

export const JobFormView: React.FC<JobFormViewProps> = ({
  existingJob,
  actorId,
  chrome,
  onSuccess,
  onCancel,
}) => {
  const { theme } = useTheme();
  const { toast } = useToast();
  const { data: taxonomy, isLoading: taxonomyLoading } = useHiringTaxonomy(true);
  const saveJobMutation = useSaveJobMutation();

  const [title, setTitle] = useState(existingJob?.title || '');
  const [slug, setSlug] = useState(existingJob?.slug || '');
  const [slugEdited, setSlugEdited] = useState(Boolean(existingJob?.slug));
  const [departmentId, setDepartmentId] = useState<string>(
    existingJob?.department_id ? String(existingJob.department_id) : ''
  );
  const [employmentType, setEmploymentType] = useState<JobEmploymentType>(
    existingJob?.employment_type || 'full_time'
  );
  const [workplaceType, setWorkplaceType] = useState<WorkplaceType>(
    existingJob?.workplace_type || 'onsite'
  );
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>(
    existingJob?.experience_level || 'mid'
  );
  const [minExp, setMinExp] = useState(
    existingJob?.min_experience_years != null ? String(existingJob.min_experience_years) : '1'
  );
  const [maxExp, setMaxExp] = useState(
    existingJob?.max_experience_years != null ? String(existingJob.max_experience_years) : ''
  );
  const [openings, setOpenings] = useState(
    existingJob?.openings ? String(existingJob.openings) : '1'
  );
  const [city, setCity] = useState(existingJob?.city || '');
  const [stateId, setStateId] = useState(
    existingJob?.state_id ? String(existingJob.state_id) : ''
  );
  const [salaryMin, setSalaryMin] = useState(
    existingJob?.salary_min != null ? String(existingJob.salary_min) : ''
  );
  const [salaryMax, setSalaryMax] = useState(
    existingJob?.salary_max != null ? String(existingJob.salary_max) : ''
  );
  const [salaryPeriod, setSalaryPeriod] = useState<SalaryPeriod>(
    existingJob?.salary_period || 'month'
  );
  const [showSalary, setShowSalary] = useState(Boolean(existingJob?.show_salary));
  const [summary, setSummary] = useState(existingJob?.summary || '');
  const [descriptionMd, setDescriptionMd] = useState(existingJob?.description_md || '');
  const [responsibilitiesText, setResponsibilitiesText] = useState(
    (existingJob?.responsibilities || []).join('\n')
  );
  const [requirementsText, setRequirementsText] = useState(
    (existingJob?.requirements || []).join('\n')
  );
  const [skillsText, setSkillsText] = useState((existingJob?.skills || []).join(', '));
  const [status, setStatus] = useState<JobStatus>(existingJob?.status || 'draft');
  const [isFeatured, setIsFeatured] = useState(Boolean(existingJob?.is_featured));
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!departmentId && taxonomy?.departments?.[0]?.id) {
      setDepartmentId(String(taxonomy.departments[0].id));
    }
  }, [departmentId, taxonomy?.departments]);

  const handleTitleChange = (val: string) => {
    setTitle(val);
    if (!slugEdited && !existingJob) {
      setSlug(slugify(val));
    }
  };

  const handleSubmit = async (targetStatus: JobStatus) => {
    setFormError(null);
    if (!departmentId) {
      setFormError('Please select a department.');
      return;
    }

    const input: JobPostingInput = {
      ...(existingJob?.id ? { id: existingJob.id } : {}),
      title: title.trim(),
      slug: (slug.trim() || slugify(title.trim())) || 'job-opening',
      department_id: Number(departmentId),
      employment_type: employmentType,
      workplace_type: workplaceType,
      experience_level: experienceLevel,
      min_experience_years: Number(minExp || 0),
      max_experience_years: maxExp.trim() ? Number(maxExp) : null,
      openings: Math.max(1, Number(openings || 1)),
      city: city.trim(),
      district: null,
      state_id: stateId ? Number(stateId) : null,
      country_code: 'IN',
      site_note: null,
      salary_min: salaryMin.trim() ? Number(salaryMin) : null,
      salary_max: salaryMax.trim() ? Number(salaryMax) : null,
      salary_currency: 'INR',
      salary_period: salaryPeriod,
      show_salary: showSalary,
      summary: summary.trim(),
      description_md: descriptionMd.trim(),
      responsibilities: splitLines(responsibilitiesText),
      requirements: splitLines(requirementsText),
      nice_to_have: existingJob?.nice_to_have || [],
      benefits: existingJob?.benefits || [],
      skills: skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      status: targetStatus,
      is_featured: isFeatured,
      apply_by: existingJob?.apply_by ?? null,
      seo_title: existingJob?.seo_title ?? null,
      seo_description: existingJob?.seo_description ?? null,
    };

    try {
      const saved = await saveJobMutation.mutateAsync({
        input,
        existingId: existingJob?.id,
        actorId,
      });
      haptics.confirm();
      toast('success', existingJob ? 'Job Updated' : 'Job Created', `"${title}" saved successfully.`);
      onSuccess(saved.id);
    } catch (err: any) {
      haptics.reject();
      setFormError(err?.message || 'Unable to save job posting');
    }
  };

  if (taxonomyLoading && !taxonomy) {
    return (
      <View style={styles.centeredLoader}>
        <ActivityIndicator size="small" color={theme.colors.link} />
      </View>
    );
  }

  const departmentOptions = (taxonomy?.departments || []).map((d) => ({
    id: String(d.id),
    label: d.name,
  }));
  const stateOptions = [
    { id: '', label: 'Select State (Optional)' },
    ...(taxonomy?.states || []).map((s) => ({ id: String(s.id), label: s.name })),
  ];

  return (
    <ScrollArea
      chrome={chrome}
      contentContainerStyle={[
        styles.formScroll,
        chrome ? { paddingTop: chrome.topInset + spacingNumeric.md } : null,
      ]}
      keyboardShouldPersistTaps="handled"
    >
      {formError ? <FormError message={formError} /> : null}

      <Card style={styles.sectionCard}>
        <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
          Core Details
        </Text>

        <Input
          label="Job Title"
          required
          value={title}
          onChangeText={handleTitleChange}
          placeholder="e.g. Boom Lift Service Technician"
        />

        <Input
          label="URL Slug"
          required
          value={slug}
          onChangeText={(val) => {
            setSlugEdited(true);
            setSlug(val.toLowerCase());
          }}
          placeholder="boom-lift-service-technician"
          autoCapitalize="none"
        />

        <DropdownFilterSelector
          label="Department"
          selectedId={departmentId}
          options={departmentOptions}
          onSelect={setDepartmentId}
          placeholder="Select Department"
        />

        <View style={styles.rowTwo}>
          <View style={styles.halfCol}>
            <Input
              label="City"
              required
              value={city}
              onChangeText={setCity}
              placeholder="e.g. Pune"
            />
          </View>
          <View style={styles.halfCol}>
            <Input
              label="Openings"
              required
              keyboardType="number-pad"
              value={openings}
              onChangeText={setOpenings}
              placeholder="1"
            />
          </View>
        </View>

        <DropdownFilterSelector
          label="State"
          selectedId={stateId}
          options={stateOptions}
          onSelect={setStateId}
          placeholder="Optional State"
        />
      </Card>

      <Card style={styles.sectionCard}>
        <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
          Classification & Experience
        </Text>

        <DropdownFilterSelector
          label="Employment Type"
          selectedId={employmentType}
          options={EMPLOYMENT_TYPES.map((t) => ({ id: t, label: t.replace(/_/g, ' ').toUpperCase() }))}
          onSelect={(val) => setEmploymentType(val as JobEmploymentType)}
        />

        <DropdownFilterSelector
          label="Workplace Type"
          selectedId={workplaceType}
          options={WORKPLACE_TYPES.map((t) => ({ id: t, label: t.toUpperCase() }))}
          onSelect={(val) => setWorkplaceType(val as WorkplaceType)}
        />

        <DropdownFilterSelector
          label="Experience Level"
          selectedId={experienceLevel}
          options={EXPERIENCE_LEVELS.map((t) => ({ id: t, label: t.toUpperCase() }))}
          onSelect={(val) => setExperienceLevel(val as ExperienceLevel)}
        />

        <View style={styles.rowTwo}>
          <View style={styles.halfCol}>
            <Input
              label="Min Experience (yrs)"
              keyboardType="decimal-pad"
              value={minExp}
              onChangeText={setMinExp}
            />
          </View>
          <View style={styles.halfCol}>
            <Input
              label="Max Experience (yrs)"
              keyboardType="decimal-pad"
              value={maxExp}
              onChangeText={setMaxExp}
              placeholder="Optional"
            />
          </View>
        </View>

        <View style={styles.rowTwo}>
          <View style={styles.halfCol}>
            <Input
              label="Salary Min (INR)"
              keyboardType="number-pad"
              value={salaryMin}
              onChangeText={setSalaryMin}
              placeholder="Optional"
            />
          </View>
          <View style={styles.halfCol}>
            <Input
              label="Salary Max (INR)"
              keyboardType="number-pad"
              value={salaryMax}
              onChangeText={setSalaryMax}
              placeholder="Optional"
            />
          </View>
        </View>

        <DropdownFilterSelector
          label="Salary Period"
          selectedId={salaryPeriod}
          options={SALARY_PERIODS.map((p) => ({ id: p, label: p.toUpperCase() }))}
          onSelect={(val) => setSalaryPeriod(val as SalaryPeriod)}
        />

        <View style={styles.switchRow}>
          <Text variant="body" style={{ color: theme.colors.ink }}>
            Display salary publicly
          </Text>
          <Switch checked={showSalary} onCheckedChange={setShowSalary} />
        </View>

        <View style={styles.switchRow}>
          <Text variant="body" style={{ color: theme.colors.ink }}>
            Feature this role on Careers page
          </Text>
          <Switch checked={isFeatured} onCheckedChange={setIsFeatured} />
        </View>
      </Card>

      <Card style={styles.sectionCard}>
        <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
          Role Description & Requirements
        </Text>

        <Textarea
          label="Short Summary (min 20 chars)"
          value={summary}
          onChangeText={setSummary}
          placeholder="Concise summary shown in career listing cards..."
          numberOfLines={3}
        />

        <Textarea
          label="Full Role Description (min 50 chars)"
          value={descriptionMd}
          onChangeText={setDescriptionMd}
          placeholder="Detailed overview of duties, equipment systems, and team scope..."
          numberOfLines={5}
        />

        <Textarea
          label="Key Responsibilities (one per line)"
          value={responsibilitiesText}
          onChangeText={setResponsibilitiesText}
          placeholder="Inspect scissor lifts prior to dispatch&#10;Complete daily preventive checks"
          numberOfLines={4}
        />

        <Textarea
          label="Requirements (one per line)"
          value={requirementsText}
          onChangeText={setRequirementsText}
          placeholder="2+ years aerial lift maintenance&#10;Valid driving license"
          numberOfLines={4}
        />

        <Input
          label="Skills (comma-separated)"
          value={skillsText}
          onChangeText={setSkillsText}
          placeholder="Hydraulics, Diagnostics, Safety"
        />
      </Card>

      <View style={styles.actionsRow}>
        <Button
          variant="outline"
          onPress={onCancel}
          style={styles.actionBtn}
          disabled={saveJobMutation.isPending}
        >
          Cancel
        </Button>
        <Button
          variant="secondary"
          onPress={() => handleSubmit(status === 'published' ? 'published' : 'draft')}
          loading={saveJobMutation.isPending}
          style={styles.actionBtn}
        >
          {existingJob ? 'Save Changes' : 'Save Draft'}
        </Button>
        {status !== 'published' ? (
          <Button
            variant="primary"
            onPress={() => {
              setStatus('published');
              void handleSubmit('published');
            }}
            loading={saveJobMutation.isPending}
            style={styles.actionBtn}
          >
            Publish
          </Button>
        ) : null}
      </View>
    </ScrollArea>
  );
};

const styles = StyleSheet.create({
  centeredLoader: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  formScroll: {
    padding: spacingNumeric.md,
    paddingBottom: 120,
    gap: spacingNumeric.md,
    maxWidth: 820,
    width: '100%',
    alignSelf: 'center',
  },
  sectionCard: {
    padding: spacingNumeric.md,
    gap: spacingNumeric.sm,
  },
  rowTwo: {
    flexDirection: 'row',
    gap: spacingNumeric.sm,
  },
  halfCol: {
    flex: 1,
    minWidth: 0,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingVertical: 4,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacingNumeric.sm,
    flexWrap: 'wrap',
  },
  actionBtn: {
    flex: 1,
    minHeight: 44,
  },
});
