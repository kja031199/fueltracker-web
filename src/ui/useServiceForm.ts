/**
 * The service form's state and what it does (#6): typing, attaching a receipt
 * photo, saving. The fill-up form's counterpart, without the scanning.
 *
 * Every save goes through `makeServiceDraft`, the one gate (invariant 1's
 * pattern): the save button is enabled exactly when the gate would pass what
 * is on screen, so the form cannot offer a save the store would refuse.
 *
 * @trap #6 — The odometer is optional, so an empty field is `null` (no
 * reading), but text that is not a number is **not** empty: it keeps the save
 * disabled rather than quietly saving the service with no reading.
 */

import { useState } from 'react';
import type { ServiceRecord } from '../data/records';
import { StaleEdit } from '../data/staleEdit';
import { editableText, parseTypedNumber } from '../domain/fillUpForm';
import { makeServiceDraft } from '../domain/serviceDraft';
import type { ServiceDraft, ServiceKind } from '../domain/serviceDraft';
import type { UnitPreferences } from '../domain/units';
import { distance } from '../domain/units';
import { useFuelLog } from './fuelLog';
import { describeFailure, prepareImage } from './receiptImage';

/** What the form holds, as typed. Numbers stay text until saved (see `useFillUpForm`). */
export interface ServiceFormState {
  readonly date: Date;
  readonly kind: ServiceKind;
  readonly odometerText: string;
  readonly costText: string;
  readonly title: string;
  readonly shop: string;
  readonly notes: string;
  readonly receiptImageData: Uint8Array | null;
}

function emptyForm(): ServiceFormState {
  return {
    date: new Date(),
    kind: 'oil',
    odometerText: '',
    costText: '',
    title: '',
    shop: '',
    notes: '',
    receiptImageData: null,
  };
}

function formFromService(record: ServiceRecord, units: UnitPreferences): ServiceFormState {
  return {
    date: new Date(record.date),
    kind: record.kind,
    odometerText: editableText(record.odometer, distance[units.distance].fromMiles),
    costText: String(record.cost),
    title: record.title,
    shop: record.shop,
    notes: record.notes,
    receiptImageData: record.receiptImageData,
  };
}

/** The draft what is on screen describes, or `null` when the gate refuses it. */
export function draftFromServiceForm(form: ServiceFormState, units: UnitPreferences, now: Date): ServiceDraft | null {
  let odometer: number | null = null;
  if (form.odometerText.trim() !== '') {
    const typed = parseTypedNumber(form.odometerText);
    if (typed === null) return null;
    odometer = distance[units.distance].toMiles(typed);
  }
  return makeServiceDraft({
    date: form.date,
    now,
    kind: form.kind,
    odometer,
    cost: parseTypedNumber(form.costText),
    title: form.title,
    shop: form.shop,
    notes: form.notes,
    receiptImageData: form.receiptImageData,
  });
}

export function useServiceForm({
  vehicleId,
  units,
  editing,
  onSaved,
}: {
  readonly vehicleId: string;
  readonly units: UnitPreferences;
  readonly editing: ServiceRecord | null;
  readonly onSaved: () => void;
}) {
  const { addService, updateService } = useFuelLog();
  const [form, setForm] = useState<ServiceFormState>(() =>
    editing === null ? emptyForm() : formFromService(editing, units),
  );
  const [saving, setSaving] = useState(false);
  const [saveProblem, setSaveProblem] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoNote, setPhotoNote] = useState<string | null>(null);

  const update = <K extends keyof ServiceFormState>(key: K, value: ServiceFormState[K]): void => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  /**
   * A receipt photo, through the same bounded intake as a fill-up's
   * (`receiptImage.ts`): only the re-encoded copy is kept. Nothing is read
   * from it.
   */
  async function attachPhoto(file: File): Promise<void> {
    setPhotoBusy(true);
    setPhotoNote(null);
    try {
      const prepared = await prepareImage(file);
      if (prepared.ok) update('receiptImageData', prepared.image.stored);
      else setPhotoNote(describeFailure(prepared.reason));
    } finally {
      setPhotoBusy(false);
    }
  }

  const draft = draftFromServiceForm(form, units, new Date());
  // Said beside the field, so a refused cost is not a silent dead end (#194).
  // An empty field is not a mistake yet: the disabled save covers it.
  const typedCost = parseTypedNumber(form.costText);
  const costInvalid = form.costText.trim() !== '' && (typedCost === null || typedCost < 0);
  const canSave = draft !== null && !saving && !photoBusy;

  async function save(): Promise<void> {
    if (draft === null) return;
    setSaving(true);
    setSaveProblem(null);
    try {
      // On the service's own car, never the selected one (#83's rule).
      if (editing === null) await addService(draft, vehicleId);
      else await updateService(editing.id, draft);
      onSaved();
    } catch (cause) {
      setSaveProblem(
        cause instanceof StaleEdit ? cause.message : 'That could not be saved. Your changes are still here; try again.',
      );
    } finally {
      setSaving(false);
    }
  }

  return { form, update, attachPhoto, photoBusy, photoNote, save, saveProblem, canSave, costInvalid };
}
