const head = [
  "Broker ID",
  "Data broker name:",
  "Data broker primary website:",
  "Data broker primary contact email address:",
  '"Requests to delete personal information:\n- Total requests received"',
  '"Requests to delete personal information:\n- Complied in whole"',
];

export const registerWith = (...rows: string[]) =>
  `\ufeff${[head.join(","), ...rows].join("\r\n")}\r\n${",".repeat(5)}\r\n`;

export const registerCsv = (count: number) =>
  registerWith(
    ...Array.from({ length: count }, (_, index) => {
      const name = `Broker ${index + 1}`;
      const site = `broker${index + 1}.example.com`;
      return `${index},${name},https://${site}/,privacy@${site},9,${count - index}`;
    }),
  );
