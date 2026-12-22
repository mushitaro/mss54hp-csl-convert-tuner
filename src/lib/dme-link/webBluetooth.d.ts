// Minimal ambient types for the Web Bluetooth API (not part of TypeScript's default DOM lib).
// Covers only what the BLE dongle's transport uses — same approach as webSerial.d.ts and
// webUsb.d.ts, and for the same reason.

interface BluetoothRemoteGATTCharacteristic extends EventTarget {
    readonly value?: DataView;
    readValue(): Promise<DataView>;
    writeValueWithResponse?(value: BufferSource): Promise<void>;
    /** The older spelling. Bluefy has had it longest, and it means the same thing on a
     *  characteristic that only offers write-with-response. */
    writeValue(value: BufferSource): Promise<void>;
    startNotifications(): Promise<BluetoothRemoteGATTCharacteristic>;
}

interface BluetoothRemoteGATTService {
    getCharacteristic(uuid: string): Promise<BluetoothRemoteGATTCharacteristic>;
}

interface BluetoothRemoteGATTServer {
    readonly connected: boolean;
    connect(): Promise<BluetoothRemoteGATTServer>;
    disconnect(): void;
    getPrimaryService(uuid: string): Promise<BluetoothRemoteGATTService>;
}

interface BluetoothDevice extends EventTarget {
    readonly id: string;
    readonly name?: string;
    readonly gatt?: BluetoothRemoteGATTServer;
}

interface Bluetooth extends EventTarget {
    requestDevice(options: { filters: { services: string[] }[] }): Promise<BluetoothDevice>;
}

interface Navigator {
    readonly bluetooth?: Bluetooth;
}
