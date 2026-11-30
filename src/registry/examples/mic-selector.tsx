'use client';

import { useState } from 'react';

import { MicSelector } from '@/components/ui/mic-selector';

export const demoMeta = [
  { id: 'live', title: 'Live enumeration with metering', component: 'MicSelectorLive' },
  { id: 'localized', title: 'Localized labels', component: 'MicSelectorLocalized' }
];

/**
 * Real devices, real metering. The interesting behavior is in the permission
 * lifecycle: before access is granted, browsers enumerate devices with EMPTY
 * labels — so the first time the dropdown opens, the picker performs the
 * unlock dance (one getUserMedia, tracks stopped immediately, re-enumeration)
 * and real names appear. Speak with the dropdown open: the header meter shows
 * the selected mic's level — that is how you tell three identical
 * "Microphone 1" entries apart.
 */
export function MicSelectorLive() {
  const [deviceId, setDeviceId] = useState('default');

  return (
    <div className='w-full max-w-md space-y-3'>
      <MicSelector value={deviceId} onValueChange={setDeviceId} />
      <p className='text-muted-foreground text-xs leading-5'>
        Selected deviceId:{' '}
        <code dir='ltr' className='text-[11px]'>
          {deviceId}
        </code>
      </p>
      <p className='text-muted-foreground text-xs leading-5'>
        Deny permission and the control degrades instead of throwing; run in an insecure context and
        it renders disabled with an explanatory label. The value normalizes across browsers: the
        empty string and Chromium&apos;s synthetic &quot;default&quot; alias are the same canonical
        entry.
      </p>
    </div>
  );
}

/**
 * Every user-facing string is a prop: here the picker speaks French, including
 * the numbered fallback for devices whose labels are still locked.
 */
export function MicSelectorLocalized() {
  return (
    <div className='w-full max-w-md'>
      <MicSelector
        defaultValue='default'
        labels={{
          trigger: 'Choisir le microphone',
          systemDefault: 'Microphone par défaut',
          noMicrophone: 'Aucun microphone',
          unsupported: 'Microphone indisponible',
          meter: 'Niveau d’entrée',
          permissionDenied: 'Permission refusée',
          unnamedDevice: (index) => `Microphone ${index}`
        }}
      />
    </div>
  );
}
