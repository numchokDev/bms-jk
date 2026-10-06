const { state } = require('../state');
const { MODBUS_SLAVE_ID, MODBUS_TIMEOUT_MS } = require('../config');

function crc16Modbus(buffer) {
  let crc = 0xFFFF;
  for (let i = 0; i < buffer.length; i++) {
    crc ^= buffer[i];
    for (let j = 0; j < 8; j++) {
      if (crc & 0x0001) { crc = (crc >> 1) ^ 0xA001; }
      else { crc >>= 1; }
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

function parseModbusResponse(buf, expectedSlaveId) {
  if (!buf || buf.length < 5) return null;
  if (buf[0] !== expectedSlaveId) return null;
  if (buf[1] === 0x83) { console.warn('Modbus exception:', buf[2]); return null; }
  if (buf[1] !== 0x03) return null;
  const byteCount = buf[2];
  if (buf.length < 3 + byteCount + 2) return null;
  const data = buf.slice(3, 3 + byteCount);
  const crcReceived = buf.readUInt16LE(3 + byteCount);
  const crcCalc = crc16Modbus(buf.slice(0, 3 + byteCount));
  if (crcReceived !== crcCalc) { console.warn('Modbus CRC mismatch'); return null; }
  const regs = [];
  for (let i = 0; i < data.length; i += 2) {
    regs.push(data.readUInt16BE(i));
  }
  return regs;
}

function modbusTemp(raw) {
  return raw / 10.0;
}

function regsToInt32(hi, lo) {
  const u32 = ((hi & 0xFFFF) * 65536) + (lo & 0xFFFF);
  return u32 > 0x7FFFFFFF ? u32 - 0x100000000 : u32;
}

function sendModbusRequestOnce(regBase, count) {
  return new Promise((resolve) => {
    if (!state.serialConn || !state.serialConn.isOpen) { resolve(null); return; }

    // Flush/drain any stale residual bytes from serial stream before sending
    try {
      if (typeof state.serialConn.flush === 'function') {
        state.serialConn.flush(() => {});
      } else if (typeof state.serialConn.read === 'function') {
        state.serialConn.read();
      }
    } catch (_) {}

    let responseData = Buffer.alloc(0);
    const expectedByteCount = count * 2;
    const fullFrameLen = 5 + expectedByteCount; // 1(slave) + 1(func) + 1(byteCount) + count*2 + 2(crc)

    const dataListener = (data) => {
      responseData = Buffer.concat([responseData, data]);

      // Robust frame alignment: scan for valid Modbus RTU header [MODBUS_SLAVE_ID, 0x03, expectedByteCount] or exception [MODBUS_SLAVE_ID, 0x83]
      let headerIdx = -1;
      for (let i = 0; i <= responseData.length - 3; i++) {
        if (responseData[i] === MODBUS_SLAVE_ID) {
          if (responseData[i + 1] === 0x03 && responseData[i + 2] === expectedByteCount) {
            headerIdx = i;
            break;
          }
          if (responseData[i + 1] === 0x83) {
            headerIdx = i;
            break;
          }
        }
      }

      if (headerIdx > 0) {
        // Discard stale leading bytes from previous timed-out frames
        responseData = responseData.slice(headerIdx);
      }

      if (headerIdx !== -1) {
        if (responseData[1] === 0x83 && responseData.length >= 5) {
          cleanup();
          // Modbus exception 04 = Slave Device Busy
          if (responseData[2] !== 4) {
            console.warn(`Modbus exception received for reg 0x${regBase.toString(16)}:`, responseData[2]);
          }
          resolve(null);
          return;
        }

        if (responseData.length >= fullFrameLen) {
          cleanup();
          const frame = responseData.slice(0, fullFrameLen);
          const regs = parseModbusResponse(frame, MODBUS_SLAVE_ID);
          resolve(regs);
        }
      }
    };

    const timeoutHandle = setTimeout(() => {
      cleanup();
      resolve(null);
    }, MODBUS_TIMEOUT_MS);

    function cleanup() {
      clearTimeout(timeoutHandle);
      if (state.serialConn) {
        state.serialConn.removeListener('data', dataListener);
      }
    }

    state.serialConn.on('data', dataListener);

    const req = buildModbusRequest(MODBUS_SLAVE_ID, regBase, count);
    state.serialConn.write(req, (err) => {
      if (err) {
        cleanup();
        console.error('Modbus write error:', err.message);
        resolve(null);
      }
    });
  });
}

async function sendModbusRequest(regBase, count, maxRetries = 1) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const result = await sendModbusRequestOnce(regBase, count);
    if (result !== null) {
      return result;
    }
    if (attempt < maxRetries) {
      // 150ms backoff delay allows the JK BMS MCU to finish internal ADC/processing and clear its UART buffer
      await new Promise(r => setTimeout(r, 150));
    }
  }
  return null;
}

module.exports = {
  crc16Modbus,
  buildModbusRequest,
  parseModbusResponse,
  modbusTemp,
  regsToInt32,
  sendModbusRequest
};
