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

const port = new SerialPort({ path: 'COM3', baudRate: 115200, autoOpen: false });

port.open(async () => {
  console.log("Testing 0x1245 (count 16)...");
  
  function q(reg, count) {
    return new Promise((resolve) => {
      let b = Buffer.alloc(0);
      const onD = (d) => { b = Buffer.concat([b, d]); };
      port.on('data', onD);
      port.write(buildModbusRequest(1, reg, count));
      setTimeout(() => {
        port.removeListener('data', onD);
        console.log(`Reg 0x${reg.toString(16)} (count ${count}) -> Recv ${b.length} bytes: ${b.toString('hex')}`);
        if (b.length >= 5) {
          const calc = crc16Modbus(b.slice(0, b.length - 2));
          const recv = b.readUInt16LE(b.length - 2);
          console.log(`CRC: ${calc === recv ? 'VALID ✅' : 'MISMATCH ❌'}`);
        }
        resolve(b);
      }, 500);
    });
  }

  await q(0x1245, 16);
  await new Promise(r => setTimeout(r, 100));

  await q(0x1240, 21);
  await new Promise(r => setTimeout(r, 100));

  await q(0x1240, 24);

  port.close(() => process.exit(0));
});
