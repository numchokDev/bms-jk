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

async function sendAndListen(reg, count) {
  return new Promise(resolve => {
    let all = Buffer.alloc(0);
    const t0 = Date.now();
    const onD = (chunk) => {
      const t = Date.now() - t0;
      console.log(`+${t}ms: received ${chunk.length} bytes: ${chunk.toString('hex')}`);
      all = Buffer.concat([all, chunk]);
    };
    port.on('data', onD);
    port.write(buildModbusRequest(1, reg, count));
    setTimeout(() => {
      port.removeListener('data', onD);
      console.log(`Total: ${all.length} bytes: ${all.toString('hex')}`);
      if (all.length >= 5) {
        const calc = crc16Modbus(all.slice(0, all.length - 2));
        const recv = all.readUInt16LE(all.length - 2);
        console.log(`CRC calc: 0x${calc.toString(16)}, recv: 0x${recv.toString(16)}, OK: ${calc === recv}`);
      }
      resolve();
    }, 800);
  });
}

port.on('open', async () => {
  console.log("Port open.");
  await new Promise(r => setTimeout(r, 200));

  console.log("\n--- Query 0x1200 count 16 ---");
  await sendAndListen(0x1200, 16);
  await new Promise(r => setTimeout(r, 100));

  console.log("\n--- Query 0x1240 count 24 ---");
  await sendAndListen(0x1240, 24);
  await new Promise(r => setTimeout(r, 100));

  console.log("\n--- Query 0x1290 count 20 ---");
  await sendAndListen(0x1290, 20);

  port.close(() => process.exit(0));
});
