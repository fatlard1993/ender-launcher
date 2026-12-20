/**
 * The game's own files, as uncompressed big-endian NBT: a root compound of named tags, each read with the tag it was
 * read as, so tags this does not know go back as they came.
 */
export const TAG = {
	end: 0,
	byte: 1,
	short: 2,
	int: 3,
	long: 4,
	float: 5,
	double: 6,
	bytes: 7,
	string: 8,
	list: 9,
	compound: 10,
	ints: 11,
	longs: 12,
};

/** A value with the tag it was read as, so writing it gives back the same bytes. */
export const tagged = (type, value) => ({ type, value });

/** An NBT file's root compound, as [name, { type, value }] entries. */
export const readNbt = bytes => {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let at = 0;
	const text = () => {
		const length = view.getUint16(at);
		const value = new TextDecoder().decode(bytes.subarray(at + 2, at + 2 + length));

		at += 2 + length;

		return value;
	};
	const payload = type => {
		switch (type) {
			case TAG.byte:
				return view.getInt8(at++);
			case TAG.short:
				return ((at += 2), view.getInt16(at - 2));
			case TAG.int:
				return ((at += 4), view.getInt32(at - 4));
			case TAG.long:
				return ((at += 8), view.getBigInt64(at - 8));
			case TAG.float:
				return ((at += 4), view.getFloat32(at - 4));
			case TAG.double:
				return ((at += 8), view.getFloat64(at - 8));
			case TAG.bytes: {
				const length = view.getInt32(at);
				const value = bytes.slice(at + 4, at + 4 + length);

				at += 4 + length;

				return value;
			}
			case TAG.string:
				return text();
			case TAG.list: {
				const inner = view.getInt8(at);
				const length = view.getInt32(at + 1);

				at += 5;

				return { inner, items: Array.from({ length }, () => payload(inner)) };
			}
			case TAG.compound: {
				const entries = [];

				for (let inner = view.getInt8(at++); inner !== TAG.end; inner = view.getInt8(at++)) {
					const name = text();

					entries.push([name, tagged(inner, payload(inner))]);
				}

				return entries;
			}
			case TAG.ints:
			case TAG.longs: {
				const length = view.getInt32(at);
				const size = type === TAG.ints ? 4 : 8;
				const value = Array.from({ length }, (_, index) =>
					size === 4 ? view.getInt32(at + 4 + index * 4) : view.getBigInt64(at + 4 + index * 8),
				);

				at += 4 + length * size;

				return value;
			}
			default:
				throw new Error(`A tag of type ${type} is not NBT`);
		}
	};
	const type = view.getInt8(at++);

	if (type !== TAG.compound) throw new Error('Not NBT: it does not begin with a compound');

	text();

	return payload(TAG.compound);
};

/** An NBT file of a root compound, as readNbt gives one. */
export const writeNbt = root => {
	const parts = [];
	const push = (size, write) => {
		const buffer = new DataView(new ArrayBuffer(size));

		write(buffer);
		parts.push(new Uint8Array(buffer.buffer));
	};
	const text = value => {
		const encoded = new TextEncoder().encode(value);

		push(2, view => view.setUint16(0, encoded.length));
		parts.push(encoded);
	};
	const payload = (type, value) => {
		switch (type) {
			case TAG.byte:
				return push(1, view => view.setInt8(0, value));
			case TAG.short:
				return push(2, view => view.setInt16(0, value));
			case TAG.int:
				return push(4, view => view.setInt32(0, value));
			case TAG.long:
				return push(8, view => view.setBigInt64(0, value));
			case TAG.float:
				return push(4, view => view.setFloat32(0, value));
			case TAG.double:
				return push(8, view => view.setFloat64(0, value));
			case TAG.bytes:
				push(4, view => view.setInt32(0, value.length));

				return parts.push(value);
			case TAG.string:
				return text(value);
			case TAG.list:
				push(5, view => {
					view.setInt8(0, value.items.length === 0 ? TAG.end : value.inner);
					view.setInt32(1, value.items.length);
				});

				return value.items.forEach(item => payload(value.inner, item));
			case TAG.compound:
				for (const [name, inner] of value) {
					push(1, view => view.setInt8(0, inner.type));
					text(name);
					payload(inner.type, inner.value);
				}

				return push(1, view => view.setInt8(0, TAG.end));
			case TAG.ints:
			case TAG.longs:
				push(4, view => view.setInt32(0, value.length));

				return value.forEach(item => payload(type === TAG.ints ? TAG.int : TAG.long, item));
			default:
				throw new Error(`No NBT tag of type ${type}`);
		}
	};

	push(1, view => view.setInt8(0, TAG.compound));
	text('');
	payload(TAG.compound, root);

	return new Uint8Array(parts.reduce((all, part) => [...all, ...part], []));
};

/** The value of a compound's tag by its name. */
export const field = (compound, name) => compound.find(([key]) => key === name)?.[1]?.value;
