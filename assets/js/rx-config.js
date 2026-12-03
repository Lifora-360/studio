/* Prescription settings. Edit here; every change is a normal commit.
 *
 * DOCTORS: shown in the "Prescribing doctor" list. Staff can also save a doctor on their own
 * device from the form. Only add doctors who have agreed to their details being listed here.
 *
 * PRESETS: one-tap medicine rows. Values are copied from Lifora's own prescriptions;
 * the doctor still checks and edits every row before signing. */

export const DOCTORS = [
  { name: 'Dr. Sajith S', qual: 'MBBS', reg: 'TNMC-205887' }
];

export const PRESETS = [
  { label: 'Vitamin D injection', medicine: 'Inj. Vitamin D 600000 IU', form: 'Injection', amount: '1', unit: 'inj', frequency: 'Every 14 days', duration: '2 injections' },
  { label: 'Vitamin B12 injection', medicine: 'Inj. Vitamin B12 1500 mcg', form: 'Injection', amount: '1', unit: 'inj', frequency: 'Every 14 days', duration: '2 injections' }
];

export const DOSAGE_FORMS = ['Tablet', 'Capsule', 'Syrup', 'Injection', 'Drops', 'Sachet', 'Powder', 'Cream', 'Ointment', 'Gel', 'Spray', 'Inhaler'];

/* "How much" units, and the unit each dosage form starts with. */
export const DOSE_UNITS = ['tab', 'cap', 'ml', 'tsp', 'drops', 'inj', 'sachet', 'scoop', 'g', 'puff', 'spray', 'application'];
export const FORM_UNIT = { Tablet: 'tab', Capsule: 'cap', Syrup: 'ml', Injection: 'inj', Drops: 'drops', Sachet: 'sachet', Powder: 'scoop',
  Cream: 'application', Ointment: 'application', Gel: 'application', Spray: 'spray', Inhaler: 'puff' };

/* "With food" choices. */
export const FOOD = ['After food', 'Before food', 'With food', 'Empty stomach', 'At bedtime'];

/* One-tap "How long" values. */
export const DURATIONS = ['3 days', '5 days', '1 week', '2 weeks', '1 month', '3 months'];
