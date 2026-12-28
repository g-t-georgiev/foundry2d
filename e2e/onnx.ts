import { Buffer } from "node:buffer";

/*
 * Writes a very small ONNX model (https://onnx.ai, protobuf) that takes and
 * gives what the model for music does: every stem is a share of what it hears.
 */

function varint(value: number): number[] {
  const bytes: number[] = [];
  for (let v = value; ; v = Math.floor(v / 128)) {
    if (v < 128) return [...bytes, v];
    bytes.push((v % 128) + 128);
  }
}
const int = (field: number, value: number) => Buffer.from([...varint(field * 8), ...varint(value)]);
const bytes = (field: number, value: Buffer | string) => {
  const data = Buffer.from(value as string);
  return Buffer.concat([Buffer.from([...varint(field * 8 + 2), ...varint(data.length)]), data]);
};
const message = (field: number, ...parts: Buffer[]) => bytes(field, Buffer.concat(parts));

const FLOAT = 1;
const INT64 = 7;

const value = (field: number, name: string, shape: readonly number[]) => {
  const dims = shape.map((size) => message(1, int(1, size)));
  const tensor = message(1, int(1, FLOAT), message(2, ...dims));
  return message(field, bytes(1, name), message(2, tensor));
};
const node = (inputs: string[], output: string, type: string, ...attributes: Buffer[]) =>
  message(1, ...inputs.map((i) => bytes(1, i)), bytes(2, output), bytes(4, type), ...attributes);

export function shareModel(shares: readonly number[], length: number): Buffer {
  const shape = [1, 1, 2, length];
  const share = (value: number, i: number) => {
    const data = Buffer.alloc(4);
    data.writeFloatLE(value);
    return message(5, int(1, 1), int(2, FLOAT), bytes(8, `share${i}`), bytes(9, data));
  };
  const axis = message(5, bytes(1, "axis"), int(3, 1), int(20, 2));
  const graph = message(
    7,
    node(["mix", "shape"], "one", "Reshape"),
    ...shares.map((_, i) => node(["one", `share${i}`], `stem${i}`, "Mul")),
    node(
      shares.map((_, i) => `stem${i}`),
      "stems",
      "Concat",
      axis
    ),
    bytes(2, "shares"),
    message(
      5,
      int(1, shape.length),
      int(2, INT64),
      bytes(7, Buffer.from(shape.flatMap(varint))),
      bytes(8, "shape")
    ),
    ...shares.map(share),
    value(11, "mix", [1, 2, length]),
    value(12, "stems", [1, shares.length, 2, length])
  );
  return Buffer.concat([int(1, 8), graph, message(8, bytes(1, ""), int(2, 17))]);
}
