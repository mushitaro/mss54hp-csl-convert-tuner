/** No definitions on this device. Not a fault to retry: the screen offers to set the file. */
export class DefinitionsMissing extends Error {
    constructor() { super('No calibration definitions on this device.'); this.name = 'DefinitionsMissing'; }
}
