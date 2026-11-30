"""Test tool (hostDeviceInputs.emulator.test.ts): a CQ-18T emulator (~/Device Emulators) on a virtual MIDI port whose desk can be "touched" from stdin -
   level <msb> <lsb> <raw>   -> announce_level_change (what the desk transmits when a fader moves)
   mute <msb> <lsb> <0|1>    -> announce_mute_change
   get-level <msb> <lsb>     -> prints the emulator's stored raw level
Prints READY once the port is open."""
import sys, threading, time
from cq18t_emulator.device import CQ18TEmulator
from cq18t_emulator.midi_port import VirtualCQ18TPort

emu = CQ18TEmulator()
lock = threading.Lock()
with VirtualCQ18TPort(emu, port_name=sys.argv[1]) as port:
    def pump():
        while True:
            with lock:
                port.poll()
            time.sleep(0.001)
    threading.Thread(target=pump, daemon=True).start()
    print("READY", flush=True)
    for line in sys.stdin:
        parts = line.split()
        if not parts: continue
        with lock:
            if parts[0] == 'level':
                for m in emu.announce_level_change((int(parts[1], 0), int(parts[2], 0)), int(parts[3], 0)): port.send(m)
            elif parts[0] == 'mute':
                for m in emu.announce_mute_change((int(parts[1], 0), int(parts[2], 0)), parts[3] == '1'): port.send(m)
            elif parts[0] == 'get-level':
                print("LEVEL", emu.state.levels.get((int(parts[1], 0), int(parts[2], 0))), flush=True)
        print("OK", flush=True)
