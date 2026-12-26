/** The few packets a server answers before anybody is in: the list ping, and a login turned away with a reason. */

export const INTENT = { status: 1, login: 2, transfer: 3 };

/** The first byte of a pre-1.7 ping, which is no packet. */
export const LEGACY_PING = 0xfe;

/** A handshake's address field runs to 1024 characters, and one character to three bytes; nothing else here is longer. */
const LONGEST_PACKET = 4096;

export const varint = value => {
	const bytes = [];
	let left = value >>> 0;

	do {
		const more = left > 0x7f;

		bytes.push((left & 0x7f) | (more ? 0x80 : 0));
		left >>>= 7;
	} while (left > 0);

	return Buffer.from(bytes);
};

/** The number at `offset` and where the next field starts, or undefined while its bytes have not all come. */
export const readVarint = (buffer, offset = 0) => {
	let value = 0;

	for (let index = 0; index < 5; index++) {
		const byte = buffer[offset + index];

		if (byte === undefined) return undefined;

		value |= (byte & 0x7f) << (7 * index);

		if (!(byte & 0x80)) return { value, next: offset + index + 1 };
	}

	throw new Error('a number longer than five bytes');
};

export const text = value => {
	const bytes = Buffer.from(value);

	return Buffer.concat([varint(bytes.length), bytes]);
};

const readText = (buffer, offset, longest) => {
	const length = readVarint(buffer, offset);

	if (length === undefined || length.value < 0 || length.next + length.value > buffer.length)
		throw new Error('a text cut short');

	const value = buffer.toString('utf8', length.next, length.next + length.value);

	if (value.length > longest) throw new Error('a text too long');

	return { value, next: length.next + length.value };
};

export const packet = (id, ...parts) => {
	const body = Buffer.concat([varint(id), ...parts]);

	return Buffer.concat([varint(body.length), body]);
};

/** The packet at `offset` and where the next begins, or undefined while it has not all come. Throws on what is none. */
export const readPacket = (buffer, offset = 0, longest = LONGEST_PACKET) => {
	const length = readVarint(buffer, offset);

	if (length === undefined) return undefined;
	if (length.value < 1 || length.value > longest) throw new Error(`a packet of ${length.value} bytes`);

	const next = length.next + length.value;

	if (buffer.length < next) return undefined;

	const id = readVarint(buffer.subarray(0, next), length.next);

	if (id === undefined) throw new Error('a packet cut short');

	return { id: id.value, body: buffer.subarray(id.next, next), next };
};

export const handshake = ({ protocol, host, port, intent }) => {
	const portBytes = Buffer.alloc(2);

	portBytes.writeUInt16BE(port);

	return packet(0, varint(protocol), text(host), portBytes, varint(intent));
};

export const readHandshake = ({ id, body }) => {
	if (id !== 0) throw new Error('no handshake');

	const protocol = readVarint(body);

	if (protocol === undefined) throw new Error('a handshake cut short');

	const host = readText(body, protocol.next, 1024);
	const intent = readVarint(body, host.next + 2);

	if (!Object.values(INTENT).includes(intent?.value)) throw new Error('a handshake with no known intent');

	return { protocol: protocol.value, host: host.value, intent: intent.value };
};

/** Who a login says it is: the name, and the uuid where the version sends one as the last field. */
export const readLoginStart = ({ id, body }) => {
	if (id !== 0) throw new Error('no login');

	const { value: name, next } = readText(body, 0, 16);
	const hex = body.length - next === 16 ? body.toString('hex', next) : undefined;

	return { name, uuid: hex?.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5') };
};

export const statusAnswer = status => packet(0, text(JSON.stringify(status)));

export const loginRefusal = reason => packet(0, text(JSON.stringify({ text: reason })));

/** The _id a 26.4 client was given with its address, as `id@host` or `host?_id=id`. */
export const connectionId = host => new URLSearchParams(host.split('?')[1] ?? '').get('_id') ?? undefined;
