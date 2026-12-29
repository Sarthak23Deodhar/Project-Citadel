import type { PatientRecord, UserProfile } from '../types';

export interface FhirResource {
  resourceType: string;
  id: string;
  [key: string]: unknown;
}

export interface FhirBundleEntry {
  fullUrl: string;
  resource: FhirResource;
}

export interface FhirBundle {
  resourceType: 'Bundle';
  id: string;
  type: 'collection';
  timestamp: string;
  total: number;
  entry: FhirBundleEntry[];
}

function buildCaseEntries(
  patient: PatientRecord,
  profile?: UserProfile | null
): FhirBundleEntry[] {
  const safeId = patient.id.replace(/[^A-Za-z0-9-]/g, '-');
  const patientRef = `urn:uuid:patient-${safeId}`;
  const locationRef = `urn:uuid:location-${safeId}`;
  const recordedIso = new Date(patient.timestamp || Date.now()).toISOString();

  const entries: FhirBundleEntry[] = [];

  // 1. Patient resource
  const patientNotes: string[] = [];
  if (profile?.bloodType) patientNotes.push(`Blood Type: ${profile.bloodType}`);
  if (profile?.allergies) patientNotes.push(`Allergies: ${profile.allergies}`);
  if (profile?.emergencyContact) patientNotes.push(`Emergency Contact: ${profile.emergencyContact}`);

  const patientResource: FhirResource = {
    resourceType: 'Patient',
    id: `patient-${safeId}`,
    name: [
      {
        use: 'official',
        text: profile?.fullName || patient.reporterName || 'Unidentified Emergency Patient',
      },
    ],
    ...(profile?.phone ? { telecom: [{ system: 'phone', value: profile.phone, use: 'mobile' }] } : {}),
    ...(profile?.birthdate ? { birthDate: profile.birthdate } : {}),
    ...(profile?.address || patient.manualAddress
      ? { address: [{ text: profile?.address || patient.manualAddress }] }
      : {}),
    ...(patientNotes.length > 0
      ? {
          extension: [
            {
              url: 'https://project-citadel.org/fhir/StructureDefinition/emergency-medical-id',
              valueString: patientNotes.join(' | '),
            },
          ],
        }
      : {}),
  };
  entries.push({ fullUrl: patientRef, resource: patientResource });

  // 2. Location resource (if GPS or manual address present)
  if (patient.location || patient.manualAddress) {
    const locationResource: FhirResource = {
      resourceType: 'Location',
      id: `location-${safeId}`,
      status: 'active',
      name: patient.manualAddress || patient.location?.address || 'Emergency Incident Coordinates',
      ...(patient.location?.address || patient.manualAddress
        ? { address: { text: patient.location?.address || patient.manualAddress } }
        : {}),
      ...(patient.location
        ? {
            position: {
              latitude: patient.location.lat,
              longitude: patient.location.lng,
            },
          }
        : {}),
    };
    entries.push({ fullUrl: locationRef, resource: locationResource });
  }

  // 3. Observation resource (LOINC 56839-4: Emergency Severity Index)
  const observationResource: FhirResource = {
    resourceType: 'Observation',
    id: `esi-${safeId}`,
    status: 'final',
    category: [
      {
        coding: [
          {
            system: 'http://terminology.hl7.org/CodeSystem/observation-category',
            code: 'exam',
            display: 'Exam',
          },
        ],
      },
    ],
    code: {
      coding: [
        {
          system: 'http://loinc.org',
          code: '56839-4',
          display: 'Emergency severity index',
        },
      ],
      text: 'Emergency Severity Index (ESI)',
    },
    subject: { reference: patientRef },
    effectiveDateTime: recordedIso,
    valueInteger: patient.esiScore,
    interpretation: [
      {
        text:
          patient.esiScore === 1
            ? 'Level 1 — Immediate life-saving intervention'
            : patient.esiScore === 2
              ? 'Level 2 — High risk / emergent'
              : patient.esiScore === 3
                ? 'Level 3 — Urgent (multiple resources)'
                : patient.esiScore === 4
                  ? 'Level 4 — Less urgent (one resource)'
                  : 'Level 5 — Non-urgent',
      },
    ],
    note: [
      {
        text: `${patient.reasoning}${patient.modelLabel ? ` [Assessed by: ${patient.modelLabel}]` : ''}`,
      },
    ],
  };
  entries.push({
    fullUrl: `urn:uuid:esi-${safeId}`,
    resource: observationResource,
  });

  // 4. Condition resource (chief complaint / presenting symptoms)
  const clinicalCode = patient.status === 'Resolved' ? 'resolved' : 'active';
  const conditionResource: FhirResource = {
    resourceType: 'Condition',
    id: `condition-${safeId}`,
    clinicalStatus: {
      coding: [
        {
          system: 'http://terminology.hl7.org/CodeSystem/condition-clinical',
          code: clinicalCode,
          display: clinicalCode === 'resolved' ? 'Resolved' : 'Active',
        },
      ],
    },
    category: [
      {
        coding: [
          {
            system: 'http://terminology.hl7.org/CodeSystem/condition-category',
            code: 'encounter-diagnosis',
            display: 'Encounter Diagnosis',
          },
        ],
      },
    ],
    code: {
      text: patient.symptoms,
    },
    subject: { reference: patientRef },
    recordedDate: recordedIso,
    note: patient.specialty ? [{ text: `Recommended Specialty: ${patient.specialty}` }] : undefined,
  };
  entries.push({
    fullUrl: `urn:uuid:condition-${safeId}`,
    resource: conditionResource,
  });

  // 5. CarePlan resource (immediate first-aid guidance + specialty dispatch)
  const carePlanResource: FhirResource = {
    resourceType: 'CarePlan',
    id: `careplan-${safeId}`,
    status: patient.status === 'Resolved' ? 'completed' : 'active',
    intent: 'order',
    title: `Emergency First-Aid & Dispatch (${patient.specialty || 'Emergency Medicine'})`,
    subject: { reference: patientRef },
    created: recordedIso,
    description: `Dispatch status: ${patient.status}${patient.assignedResponderId ? ` | Responder: ${patient.assignedResponderName || patient.assignedResponderId}` : ''}${patient.eta ? ` | ETA: ${patient.eta}` : ''}`,
    activity: (patient.firstAidGuidance || []).map((step) => ({
      detail: {
        status: patient.status === 'Resolved' ? 'completed' : 'in-progress',
        description: step,
      },
    })),
  };
  entries.push({
    fullUrl: `urn:uuid:careplan-${safeId}`,
    resource: carePlanResource,
  });

  return entries;
}

export function buildFhirEmergencyBundle(
  patient: PatientRecord,
  profile?: UserProfile | null
): FhirBundle {
  const entry = buildCaseEntries(patient, profile);
  return {
    resourceType: 'Bundle',
    id: `citadel-fhir-${patient.id.replace(/[^A-Za-z0-9-]/g, '-')}`,
    type: 'collection',
    timestamp: new Date().toISOString(),
    total: entry.length,
    entry,
  };
}

export function buildFhirBatchBundle(patients: PatientRecord[]): FhirBundle {
  const entry = patients.flatMap((patient) => buildCaseEntries(patient));
  return {
    resourceType: 'Bundle',
    id: `citadel-fhir-batch-${Date.now()}`,
    type: 'collection',
    timestamp: new Date().toISOString(),
    total: entry.length,
    entry,
  };
}

export function downloadFhirJson(filename: string, bundle: FhirBundle): void {
  const blob = new Blob([JSON.stringify(bundle, null, 2)], {
    type: 'application/fhir+json;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
