# TUNER BLE dongle

English | [日本語](README.ja.md)

A self-built OBD-II dongle that lets an iPhone talk to an MSS54HP DME over BLE. An OBD-II plug, a power
supply, a K-line driver and an ESP32-C3, all of them parts you can buy, on a piece of perfboard.

> **It has not been proven on real hardware.** The circuit was designed from the parts' datasheets, the
> firmware has been compiled, and its protocol code has been run on a PC against TUNER's own. The board, the
> radio and the car are for the builder to check, in the order of "On the desk" below.

| | |
|---|---|
| Works | Identity, READ, live logging, reading and clearing adaptations, reading the flash counter |
| Locked | WRITE, the flash-counter reset, FAST READ, commanding the cams: closed [until proven on a bench DME](#what-opens-the-lock-on-writing) |
| Phone | iPhone or iPad with [Bluefy](https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055), a free browser. Neither Safari nor Chrome for iOS has Bluetooth |
| TUNER build | The ACW build. The production build does not offer it |
| Car | One where a K+DCAN cable in the OBD-II port already works with TUNER. The dongle uses the same pin 7 |

## Build it

Work from the [schematic](hardware/schematic.svg) and the [parts list](hardware/BOM.csv). The parts list also
says what must hold for a substitute.

Go in this order and measure after every step. Measuring only at the end lets one mistake take the ESP32 with
it.

You need a multimeter, a soldering iron, a 12 V bench supply with a current limit, and a USB-C data cable.

### 1. Flash it

Do this while nothing is connected to the XIAO. **Never connect USB while the dongle is in the car.** The
XIAO's 5V pin is USB's 5 V itself, so both at once join the car's supply to the PC.

With a finished image at hand (`firmware/dist/tuner-ble-dongle-0.1.0.bin`):

```powershell
py -m pip install --user esptool
```

```powershell
py -m esptool --chip esp32c3 write-flash 0x0 dongle\firmware\dist\tuner-ble-dongle-0.1.0.bin
```

From source (the repository does not carry the image). On Windows, give the tools a short path: in the default
place they pass the 260-character limit, and the install can stop halfway without an error.

```powershell
py -m pip install --user platformio
```

```powershell
$env:PLATFORMIO_CORE_DIR='C:\pio'; $env:PLATFORMIO_WORKSPACE_DIR='C:\pio\ws'; $env:PYTHONUTF8='1'; py -m platformio run -d dongle\firmware -t upload
```

If no port is found, hold the XIAO's B (BOOT) button while plugging USB in.

Then **fit the antenna that came with it**. Without it the range is a few centimetres. Pairing can be tried at
this point already: joining D3 to GND for 3 seconds is the same as [holding the button](#pairing).

### 2. Power (J1, F1, CR1, CR2, C1, U2, C2)

Leave the XIAO and the L9637D out for now. Set the supply to 12.0 V with a 100 mA limit, plus to pin 16 of J1,
minus to pins 4 and 5.

| Measure | Expect |
|---|---|
| +12P (after CR1) | 11.2 to 11.6 V |
| +5V (U2 pin 3) | 4.8 to 5.2 V |
| Current | A few mA. If it hits the limit, switch off at once and check which way round CR1 and CR2 are |
| Supply reversed | +12P stays at 0 V, and almost no current |

### 3. The XIAO (CR3, U3, SW1, R4, R3, LED1)

Unplug USB first. The radio draws its current in peaks, so raise the supply's limit to 300 mA. Leave D0, D6,
D8 and D9 open: they are used while it boots.

| Measure | Expect |
|---|---|
| XIAO 5V | 4.4 to 4.8 V |
| XIAO 3V3 | 3.2 to 3.4 V |
| LED | A short blink every 2 seconds |

### 4. The K-line (U1, C3, C4, R1, R2, CR4)

Check where pin 1 of the L9637D is before soldering it. C3 goes right beside pin 7, C4 right beside pin 3.

| Measure | Expect |
|---|---|
| K (J1 pin 7) | About the same as +12P (11 V and something) |
| TX (U1 pin 4) and RX (pin 1) | Both 3.3 V |
| K joined to GND for a few seconds | RX goes close to 0 V. R1 holds the current to about 22 mA, so nothing is harmed |

### 5. The case

**An insulated case is not optional.** Pin 16 is at 12 V with the ignition off. Keep metal away from the
antenna, and leave the button and the LED within reach.

## On the desk

Before the car, check the whole path with only the supply, the dongle and the iPhone. The dongle hears what it
puts on the K-line itself, so both directions of the circuit can be tried without a car.

Supply 12 V, [pair](#pairing), and press CONNECTION in TUNER. There is no DME, so it always fails. What counts
is how:

| TUNER says | Meaning |
|---|---|
| `Timed out waiting for 2 byte(s) (received 0)` | **Pass.** What was sent came back over the K-line, and only the DME's answer is missing |
| `Timed out waiting for 8 byte(s) (received 0)` | What was sent does not come back. Check R2 and TX, R1 and K, and RX |
| `BreakError` or `FramingError` | K or RX is stuck low. Check R1, a short at CR4, and which way round U1 is |
| `The dongle did not accept this phone` | Not paired yet: see below |

A PC should do as well (not tried): on one with Bluetooth, run `npm run dev` and open
<http://localhost:5054/?transport=webble> in Chrome.

## Use it

### Prepare the iPhone

1. Install Bluefy from the App Store.
2. Settings → Display & Brightness → Auto-Lock → Never. When the screen goes off, the radio goes with it. Put it
   back when you are done.
3. Open TUNER's ACW build in Safari and press CONNECTION. It offers a button that opens the page in Bluefy.

Bluefy keeps its own storage. Sessions kept in Safari are not visible there, so SYNC or DOWNLOAD what you need
first.

### Pairing

1. Hold the dongle's button for 3 seconds. The LED blinks quickly.
2. Within a minute, press CONNECTION in TUNER, choose `TUNER-BLE-XXXX`, and tap Pair when the iPhone asks.

The button is not needed again after that. While it has not been pressed, no new phone is accepted. The dongle
remembers four phones; pairing a fifth forgets the oldest.

| LED | Meaning |
|---|---|
| Quick blinking | Accepting a new phone (1 minute) |
| Steady | A phone is connected |
| A blink every 2 seconds | Waiting |
| Off | Asleep. The button wakes it |

Holding the button for 10 seconds forgets every phone. After that, and after flashing the image again, also
choose "Forget This Device" for `TUNER-BLE-XXXX` in the iPhone's Settings → Bluetooth. If only one side
remembers, they cannot connect.

### The first time in the car

1. With the engine stopped, plug the dongle in, then switch the ignition on.
2. Press CONNECTION and check that the identity (software number and VIN) is what the cable shows.
3. READ once. TUNER compares what it read with the DME's own checksums. **If it says the checksum does not match,
   do not use that BIN.**
4. Compare it with a BIN read over the cable. If they are identical, reading has passed.
5. Log first at idle, standing still, for 10 minutes. After that, drive with a passenger watching it.

The radio's round trips make it slower than a cable. By calculation each exchange takes 20 to 35 ms more, and a
READ that takes about 2 minutes over a cable takes some ten to twenty seconds longer. This has not been measured.

### Do not leave it plugged in

It goes to sleep 30 minutes after the last use, and asleep it still draws some 2 to 3 mA at 12 V (calculated from
the datasheets): 1.2 to 2.4 Ah a month. Unplug it when you are done.

It has not been through the supply tests for vehicle equipment (ISO 7637 and the like). Unplug it before a jump
start or before connecting a charger.

## What opens the lock on writing

A WRITE erases first and writes after. If the radio drops in between, the DME is left with an empty data area and
the car cannot be used until it has been written again. So TUNER refuses erasing, writing and cam commands over
BLE before the first byte is sent (`BLE_HAZARDS_PROVEN` in `src/lib/dme-link/webBleTransport.ts`).

Before opening it, all of this has to pass on **a DME that is out of the car and can be recovered in boot mode**:

1. READ 10 times in a row: every image identical, every checksum right.
2. In the middle of a READ: lock the screen, take a call, close Bluefy, walk out of range, pull the dongle's
   supply. Each time TUNER reports an error, and after reconnecting a READ completes.
3. An idle log runs for 60 minutes without a break.
4. In a local build with the lock open, WRITE with FULL VERIFY 10 times. Every one verifies.
5. Cut the radio on purpose, right after the erase and again halfway through the write. Another WRITE brings the
   DME back. Check as well that the cable and boot mode can recover it if that fails.

FAST READ stays unavailable over BLE even then. It needs 125000 baud, and the L9637D is specified up to 50 kHz.

## What is in here

| | |
|---|---|
| [hardware/](hardware/) | Schematic and parts list |
| [firmware/lib/dongle_core/](firmware/lib/dongle_core/) | The part that holds the protocol. It touches no hardware, so it also runs on a PC |
| [firmware/src/main.c](firmware/src/main.c) | The ESP32-C3 around it: BLE, UART, button, LED, sleep |
| [PROTOCOL.md](PROTOCOL.md) | The format between the phone and the dongle |
| `npm run verify:ble-transport` | Runs TUNER's own code against the firmware's protocol code and a simulated DME |
| `npm run build:dongle-wasm` | After a change to `dongle_core.c`, rebuilds the copy that check uses (needs Emscripten) |

The dongle only passes K-line frames through. It never sends anything to the car by itself and never repeats
anything. When the phone's connection ends the K-line goes quiet, and to the DME that looks like a cable being
pulled.
