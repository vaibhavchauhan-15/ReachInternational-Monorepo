import { requireRole } from "@/lib/dal";
import { getEquipmentFilterOptions } from "@/lib/data/equipment-admin";
import { EquipmentEditorFormClient } from "@/components/equipment-admin/EquipmentEditorFormClient";

export default async function NewEquipmentPage() {
  await requireRole("super_admin", "admin", "manager", "marketing");

  const filterOptions = await getEquipmentFilterOptions();

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto">
      <EquipmentEditorFormClient
        brands={filterOptions.brands}
        categories={filterOptions.categories}
        specDefinitions={filterOptions.specDefinitions}
      />
    </div>
  );
}
