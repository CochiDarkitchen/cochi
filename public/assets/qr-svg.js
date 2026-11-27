/* Generador de Código QR (ISO/IEC 18004, Modo Byte, Nivel M, Versiones 1-6) sin dependencias externas */
(function (root) {
  'use strict';

  // Tablas para versiones 1 a 6, Nivel de corrección M (1 bloque en v1-v5, 2 bloques en v6)
  // [totalDataBytes, ecBytesPerBlock, numBlocks, alignmentCenter]
  const VERSIONS = [
    null,
    [16, 10, 1, []],
    [28, 16, 1, [6, 18]],
    [44, 26, 1, [6, 22]],
    [64, 18, 2, [6, 26]],
    [86, 24, 2, [6, 30]],
    [108, 16, 4, [6, 34]]
  ];

  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const rootVal = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], rootVal);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const res = new Uint8Array(ecLen);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ res[0];
      for (let j = 0; j < ecLen - 1; j++) res[j] = res[j + 1] ^ gfMul(gen[j + 1], factor);
      res[ecLen - 1] = gfMul(gen[ecLen], factor);
    }
    return res;
  }

  function encodeMatrix(text) {
    const utf8 = new TextEncoder().encode(String(text || ''));
    let ver = 1;
    while (ver <= 6 && utf8.length > VERSIONS[ver][0] - 2) ver++;
    if (ver > 6) throw new Error('El enlace es demasiado largo para el código QR.');
    const [totalData, ecLen, blocks, align] = VERSIONS[ver];

    // Construir flujo de bits (modo Byte = 0100, longitud de 8 bits en v1-v9)
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };
    pushBits(0b0100, 4);
    pushBits(utf8.length, 8);
    for (const b of utf8) pushBits(b, 8);
    const maxBits = totalData * 8;
    for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataBytes = new Uint8Array(totalData);
    for (let i = 0; i < bits.length / 8; i++) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i * 8 + j];
      dataBytes[i] = byte;
    }
    const pads = [0xec, 0x11];
    for (let i = bits.length / 8, p = 0; i < totalData; i++, p ^= 1) dataBytes[i] = pads[p];

    // Dividir en bloques e intercalar con Reed-Solomon
    const blockSize = totalData / blocks;
    const dataBlocks = [];
    const ecBlocks = [];
    for (let b = 0; b < blocks; b++) {
      const slice = dataBytes.subarray(b * blockSize, (b + 1) * blockSize);
      dataBlocks.push(slice);
      ecBlocks.push(rsEncode(slice, ecLen));
    }
    const codewords = [];
    for (let i = 0; i < blockSize; i++) for (let b = 0; b < blocks; b++) codewords.push(dataBlocks[b][i]);
    for (let i = 0; i < ecLen; i++) for (let b = 0; b < blocks; b++) codewords.push(ecBlocks[b][i]);

    const size = ver * 4 + 17;
    const grid = Array.from({ length: size }, () => new Int8Array(size));
    const reserved = Array.from({ length: size }, () => new Uint8Array(size));

    const setFixed = (r, c, val) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      grid[r][c] = val ? 1 : 0;
      reserved[r][c] = 1;
    };

    const placeFinder = (row, col) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const inInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setFixed(row + dr, col + dc, inOuter && (onBorder || inInner));
        }
      }
    };
    placeFinder(0, 0);
    placeFinder(0, size - 7);
    placeFinder(size - 7, 0);

    // Patrones de alineación
    if (align.length) {
      for (const r of align) {
        for (const c of align) {
          if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              setFixed(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
            }
          }
        }
      }
    }

    // Líneas de sincronización
    for (let i = 8; i < size - 8; i++) {
      if (!reserved[6][i]) setFixed(6, i, i % 2 === 0);
      if (!reserved[i][6]) setFixed(i, 6, i % 2 === 0);
    }

    // Módulo oscuro y reserva de información de formato
    setFixed(size - 8, 8, 1);
    for (let i = 0; i < 9; i++) {
      if (!reserved[8][i]) reserved[8][i] = 1;
      if (!reserved[i][8]) reserved[i][8] = 1;
    }
    for (let i = 0; i < 8; i++) {
      reserved[8][size - 1 - i] = 1;
      reserved[size - 1 - i][8] = 1;
    }

    // Colocar bits de datos en zig-zag de derecha a izquierda
    const stream = [];
    for (const cw of codewords) for (let i = 7; i >= 0; i--) stream.push((cw >>> i) & 1);
    let bitIdx = 0;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let step = 0; step < size; step++) {
        const r = upward ? size - 1 - step : step;
        for (let dx = 0; dx < 2; dx++) {
          const c = right - dx;
          if (!reserved[r][c]) {
            const bit = bitIdx < stream.length ? stream[bitIdx++] : 0;
            // Máscara 0: (r + c) % 2 === 0
            grid[r][c] = bit ^ ((r + c) % 2 === 0 ? 1 : 0);
          }
        }
      }
      upward = !upward;
    }

    // Bits de formato para Nivel M (00) + Máscara 0 (000) -> 0b101010000010010 (0x5412)
    const fmt = 0x5412;
    const fmtCoords1 = [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,7],[8,8],[7,8],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8]];
    const fmtCoords2 = [
      [size - 1, 8],[size - 2, 8],[size - 3, 8],[size - 4, 8],[size - 5, 8],[size - 6, 8],[size - 7, 8],
      [8, size - 8],[8, size - 7],[8, size - 6],[8, size - 5],[8, size - 4],[8, size - 3],[8, size - 2],[8, size - 1]
    ];
    for (let i = 0; i < 15; i++) {
      const bit = (fmt >>> i) & 1;
      grid[fmtCoords1[i][0]][fmtCoords1[i][1]] = bit;
      grid[fmtCoords2[i][0]][fmtCoords2[i][1]] = bit;
    }

    return { size, grid };
  }

  function toSvg(text, options = {}) {
    const { size, grid } = encodeMatrix(text);
    const margin = options.margin ?? 3;
    const total = size + margin * 2;
    const fg = options.fg || '#181614';
    const bg = options.bg || '#ffffff';
    let path = '';
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (grid[r][c]) path += `M${c + margin},${r + margin}h1v1h-1z`;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="Código QR de Cochi"><rect width="${total}" height="${total}" rx="2.2" fill="${bg}"/><path d="${path}" fill="${fg}"/></svg>`;
  }

  root.CochiQR = { encodeMatrix, toSvg };
})(typeof window !== 'undefined' ? window : globalThis);
