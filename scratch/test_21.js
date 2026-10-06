const { SerialPort } = require('serialport');

function crc16Modbus(buffer) {
  let crc = 0xFFFF;
  for (let i = 0; i < buffer.length; i++) {
    crc ^= buffer[i];
    for (let j = 0; j < 8; j++) {
      if (crc & 0x0001) crc = (crc >> 1) ^ 0xA001;
      else crc >>= 1;
    }
  }
  return crc;
}

function buildModbusRequest(slaveId, startReg, count) {
  const buf = Buffer.alloc(6);
  buf[0] = slaveId;
  buf[1] = 0x03;
  buf.writeUInt16BE(startReg, 2);
  buf.writeUInt16BE(count, 4);
  const crc = crc16Modbus(buf);
  const full = Buffer.alloc(8);
  buf.copy(full);
  full.writeUInt16LE(crc, 6);
  return full;
}

const port = new SerialPort({ path: 'COM3', baudRate: 115200 });

async function query(count) {
  return new Promise(resolve => {
    let b = Buffer.alloc(0);
    const onD = (d) => { b = Buffer.concat([b, d]); };
    port.on('data', onD);
    port.write(buildModbusRequest(1, 0x1240, count));
    setTimeout(() => {
      port.removeListener('data', onD);
      const expected = 5 + count * 2;
      let ok = false;
      if (b.length === expected) {
        const calc = crc16Modbus(b.slice(0, b.length - 2));
        const recv = b.readUInt16LE(b.length - 2);
        ok = calc === recv;
      }
      console.log(`count=${count}: recv=${b.length}/${expected} bytes | CRC OK: ${ok}`);
      if (ok) {
        const regs = [];
        for (let i = 3; i < b.length - 2; i += 2) regs.push(b.readUInt16BE(i));
        console.log(`Resistances: cell 1=${regs[5]/1000} mΩ ... cell 16=${regs[20]/1000} mΩ`);
      }
      resolve(ok);
    }, 400);
  });
}

port.on('open', async () => {
  console.log("Testing various counts for 0x1240...");
  for (let c of [21, 24, 21, 24, 21, 24]) {
    await query(c);
    await new Promise(r => setTimeout(r, 100));
  }
  port.close(() => process.exit(0));
});
