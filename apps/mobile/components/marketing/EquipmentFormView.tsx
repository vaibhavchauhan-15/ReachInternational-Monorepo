import React, { useEffect, useState } from 'react';
import { View, StyleSheet, ActivityIndicator } from 'react-native';
import { spacingNumeric } from '@reachinternational/design-tokens';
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
  useMarketingTaxonomy,
  useMarketingMutations,
  type EquipmentDetailItem,
} from '../../lib/hooks/useMarketingData';
import { useToast } from '../ui/overlay';
import { haptics } from '../../lib/haptics';
import type { CollapsibleScrollChrome } from '../navigation/ScrollChromeContext';

interface EquipmentFormViewProps {
  existingModel?: EquipmentDetailItem | null;
  actorId?: string;
  chrome?: CollapsibleScrollChrome;
  onSuccess: () => void;
  onCancel: () => void;
}

export const EquipmentFormView: React.FC<EquipmentFormViewProps> = ({
  existingModel,
  actorId,
  chrome,
  onSuccess,
  onCancel,
}) => {
  const { theme } = useTheme();
  const { toast } = useToast();
  const { data: taxonomy, isLoading: taxonomyLoading } = useMarketingTaxonomy(true);
  const { saveModel } = useMarketingMutations();

  const [modelName, setModelName] = useState(existingModel?.model_name || '');
  const [modelNumber, setModelNumber] = useState(existingModel?.model_number || '');
  const [slug, setSlug] = useState(existingModel?.slug || '');
  const [slugEdited, setSlugEdited] = useState(Boolean(existingModel?.slug));
  const [brandId, setBrandId] = useState(existingModel?.brand_id || '');
  const [categoryId, setCategoryId] = useState(existingModel?.category_id || '');
  const [power, setPower] = useState(existingModel?.power || 'electric');
  const [summary, setSummary] = useState(
    existingModel?.summary || existingModel?.short_description || ''
  );
  const [fullDesc, setFullDesc] = useState(
    existingModel?.full_description || existingModel?.description_md || ''
  );
  const [workingHeight, setWorkingHeight] = useState(
    existingModel?.max_working_height_m != null
      ? String(existingModel.max_working_height_m)
      : ''
  );
  const [platformHeight, setPlatformHeight] = useState(
    existingModel?.max_platform_height_m != null
      ? String(existingModel.max_platform_height_m)
      : ''
  );
  const [capacityKg, setCapacityKg] = useState(
    existingModel?.capacity_kg != null ? String(existingModel.capacity_kg) : ''
  );
  const [weightKg, setWeightKg] = useState(
    existingModel?.weight_kg != null ? String(existingModel.weight_kg) : ''
  );
  const [rentalAvailable, setRentalAvailable] = useState(
    existingModel?.rental_available ?? true
  );
  const [purchaseAvailable, setPurchaseAvailable] = useState(
    existingModel?.purchase_available ?? true
  );
  const [isFeatured, setIsFeatured] = useState(Boolean(existingModel?.is_featured));
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!brandId && taxonomy?.brands?.[0]?.id) {
      setBrandId(taxonomy.brands[0].id);
    }
    if (!categoryId && taxonomy?.categories?.[0]?.id) {
      setCategoryId(taxonomy.categories[0].id);
    }
  }, [brandId, categoryId, taxonomy]);

  const handleNameChange = (val: string) => {
    setModelName(val);
    if (!slugEdited && !existingModel) {
      setSlug(slugify(val));
    }
  };

  const handleSave = async (targetStatus: 'draft' | 'published' | 'archived') => {
    setFormError(null);
    if (!brandId || !categoryId) {
      setFormError('Please select both a brand and a machinery category.');
      return;
    }

    try {
      await saveModel.mutateAsync({
        actorId,
        input: {
          ...(existingModel?.id ? { id: existingModel.id, version: existingModel.version } : {}),
          brand_id: brandId,
          category_id: categoryId,
          model_name: modelName.trim(),
          model_number: modelNumber.trim(),
          slug: (slug.trim() || slugify(modelName.trim())) || 'equipment-model',
          power,
          status: targetStatus,
          summary: summary.trim() || null,
          full_description: fullDesc.trim(),
          primary_image_url: existingModel?.primary_image_url || '/images/awp_scissor_lift.jpg',
          max_working_height_m: workingHeight.trim() ? Number(workingHeight) : null,
          max_platform_height_m: platformHeight.trim() ? Number(platformHeight) : null,
          capacity_kg: capacityKg.trim() ? parseInt(capacityKg, 10) : null,
          weight_kg: weightKg.trim() ? parseInt(weightKg, 10) : null,
          rental_available: rentalAvailable,
          purchase_available: purchaseAvailable,
          is_featured: isFeatured,
          indoor_use: true,
          outdoor_use: power === 'diesel' || power === 'hybrid',
        },
      });
      haptics.confirm();
      toast(
        'success',
        existingModel ? 'Equipment Updated' : 'Equipment Added',
        `"${modelName}" saved as ${targetStatus}.`
      );
      onSuccess();
    } catch (err: any) {
      haptics.reject();
      setFormError(err?.message || 'Unable to save equipment model.');
    }
  };

  if (taxonomyLoading && !taxonomy) {
    return (
      <View style={styles.centeredLoader}>
        <ActivityIndicator size="small" color={theme.colors.link} />
      </View>
    );
  }

  return (
    <ScrollArea
      chrome={chrome}
      contentContainerStyle={[
        styles.scrollContent,
        chrome ? { paddingTop: chrome.topInset + spacingNumeric.md } : null,
      ]}
      keyboardShouldPersistTaps="handled"
    >
      {formError ? <FormError message={formError} /> : null}

      <Card style={styles.sectionCard}>
        <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
          Catalog Identity
        </Text>

        <Input
          label="Model Name"
          required
          value={modelName}
          onChangeText={handleNameChange}
          placeholder="e.g. JLG 2632ES Electric Scissor Lift"
        />

        <View style={styles.rowTwo}>
          <View style={styles.halfCol}>
            <Input
              label="Model Number"
              required
              value={modelNumber}
              onChangeText={setModelNumber}
              placeholder="2632ES"
            />
          </View>
          <View style={styles.halfCol}>
            <Input
              label="URL Slug"
              required
              value={slug}
              onChangeText={(v) => {
                setSlugEdited(true);
                setSlug(v.toLowerCase());
              }}
              autoCapitalize="none"
            />
          </View>
        </View>

        <DropdownFilterSelector
          label="Brand"
          selectedId={brandId}
          options={(taxonomy?.brands || []).map((b) => ({ id: b.id, label: b.name }))}
          onSelect={setBrandId}
        />

        <DropdownFilterSelector
          label="Category"
          selectedId={categoryId}
          options={(taxonomy?.categories || []).map((c) => ({ id: c.id, label: c.name }))}
          onSelect={setCategoryId}
        />

        <DropdownFilterSelector
          label="Power Source"
          selectedId={power}
          options={[
            { id: 'electric', label: 'Electric' },
            { id: 'diesel', label: 'Diesel' },
            { id: 'hybrid', label: 'Hybrid' },
            { id: 'bi_energy', label: 'Bi-Energy' },
            { id: 'manual', label: 'Manual' },
          ]}
          onSelect={setPower}
        />
      </Card>

      <Card style={styles.sectionCard}>
        <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
          Key Specifications & Availability
        </Text>

        <View style={styles.rowTwo}>
          <View style={styles.halfCol}>
            <Input
              label="Max Working Height (m)"
              keyboardType="decimal-pad"
              value={workingHeight}
              onChangeText={setWorkingHeight}
              placeholder="9.75"
            />
          </View>
          <View style={styles.halfCol}>
            <Input
              label="Platform Height (m)"
              keyboardType="decimal-pad"
              value={platformHeight}
              onChangeText={setPlatformHeight}
              placeholder="7.77"
            />
          </View>
        </View>

        <View style={styles.rowTwo}>
          <View style={styles.halfCol}>
            <Input
              label="Capacity (kg)"
              keyboardType="number-pad"
              value={capacityKg}
              onChangeText={setCapacityKg}
              placeholder="230"
            />
          </View>
          <View style={styles.halfCol}>
            <Input
              label="Weight (kg)"
              keyboardType="number-pad"
              value={weightKg}
              onChangeText={setWeightKg}
              placeholder="2150"
            />
          </View>
        </View>

        <View style={styles.switchRow}>
          <Text variant="body" style={{ color: theme.colors.ink }}>
            Available for Rental
          </Text>
          <Switch checked={rentalAvailable} onCheckedChange={setRentalAvailable} />
        </View>

        <View style={styles.switchRow}>
          <Text variant="body" style={{ color: theme.colors.ink }}>
            Available for Purchase
          </Text>
          <Switch checked={purchaseAvailable} onCheckedChange={setPurchaseAvailable} />
        </View>

        <View style={styles.switchRow}>
          <Text variant="body" style={{ color: theme.colors.ink }}>
            Featured on Website Homepage
          </Text>
          <Switch checked={isFeatured} onCheckedChange={setIsFeatured} />
        </View>
      </Card>

      <Card style={styles.sectionCard}>
        <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
          Descriptions
        </Text>
        <Textarea
          label="Short Summary (min 10 chars to publish)"
          value={summary}
          onChangeText={setSummary}
          placeholder="Compact zero-emission electric scissor lift ideal for indoor warehousing..."
          numberOfLines={2}
        />
        <Textarea
          label="Full Technical Description (min 10 chars)"
          value={fullDesc}
          onChangeText={setFullDesc}
          placeholder="Detailed overview, safety compliance, and industrial use cases..."
          numberOfLines={5}
        />
      </Card>

      <View style={styles.actionsRow}>
        <Button
          variant="outline"
          onPress={onCancel}
          style={styles.flexBtn}
          disabled={saveModel.isPending}
        >
          Cancel
        </Button>
        <Button
          variant="secondary"
          onPress={() => void handleSave('draft')}
          loading={saveModel.isPending}
          style={styles.flexBtn}
        >
          Save Draft
        </Button>
        <Button
          variant="primary"
          onPress={() => void handleSave('published')}
          loading={saveModel.isPending}
          style={styles.flexBtn}
        >
          Publish
        </Button>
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
  scrollContent: {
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
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacingNumeric.sm,
  },
  flexBtn: {
    flex: 1,
    minHeight: 44,
  },
});
