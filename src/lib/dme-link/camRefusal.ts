import { Ds2Status, type VanosAck } from '@/ported/ds2-tool/ds2';

/**
 * The dispatcher's own refusal of a cam command: an answer, not a fault of the line. It is what a car
 * without DS2 VMAX says above 20 km/h (`DS2_VMAX`), before the VANOS code sees the angle.
 */
export const CAM_COMMAND_REJECTED: VanosAck = {
    code: Ds2Status.REJECTED, accepted: false, retryable: false,
    message: 'DME が指令を断りました（0xA2）。DS2 VMAX が入っていない車は、20 km/h を超えると断ります。',
};
