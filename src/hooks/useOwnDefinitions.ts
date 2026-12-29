'use client';

import { useEffect, useRef } from 'react';
import type { GateInfo } from '@/hooks/useGateStatus';
import { forgetCalCatalog } from '@/lib/calibration/catalog';
import { DEFINITIONS_INCLUDED } from '@/lib/material/load';
import { syncOwnDevices } from '@/lib/material/ownDevices';

/**
 * Brings this account's definitions to this device once per page, when the gate says who is signed
 * in. `onArrived` runs when a build without the catalog has just received one, so an open
 * CALIBRATION tab fills in without a reload.
 */
export function useOwnDefinitions(gate: GateInfo['state'], onArrived: () => void) {
    const done = useRef(false);
    const arrived = useRef(onArrived);
    useEffect(() => { arrived.current = onArrived; }, [onArrived]);

    useEffect(() => {
        if (gate !== 'active' || done.current) return;
        done.current = true;
        void syncOwnDevices().then(result => {
            // Asked again on the next sign-in answer; the copy already here goes on working.
            if (result === 'unreachable') done.current = false;
            if (result === 'updated' && !DEFINITIONS_INCLUDED) {
                forgetCalCatalog();
                arrived.current();
            }
        });
    }, [gate]);
}
