"use strict";

// A closed set of fictional end-of-day snapshots. No account, storage or network access.
// Aggregates are derived from positions, and cash movements only change their own book.
const demoPortfolio = (() => {
  const rates = { USD: 1, CNY: 7.2, HKD: 7.78 };
  const books = {
    us: { name: "美股", currency: "USD" },
    cn: { name: "A股", currency: "CNY" },
    crypto: { name: "虚拟货币", currency: "USD" },
  };
  const sources = [
    { id: "broker", plugin: "longbridge", name: "长桥", icon: "longbridge.png", type: "证券", book: "us" },
    { id: "manual", name: "A股账户", type: "手工", book: "cn" },
    { id: "binance", plugin: "binance", name: "Binance", icon: "binance.svg", type: "交易所", book: "crypto" },
    { id: "okx", plugin: "okx", name: "OKX", icon: "okx.svg", type: "交易所", book: "crypto" },
    { id: "wallet", plugin: "evm-watch-ethereum", name: "Ethereum", icon: "ethereum.svg", type: "钱包", book: "crypto" },
  ];
  const positions = [
    { source: "broker", code: "MSFT", name: "Microsoft", quantity: 140, price: 421.35 },
    { source: "broker", code: "AAPL", name: "Apple", quantity: 215, price: 193.18 },
    { source: "broker", code: "USD", name: "美元现金", quantity: 10370.56, price: 1 },
    { source: "manual", code: "A股账户", name: "手工余额", balance: 459873.25 },
    { source: "binance", code: "BTC", name: "Bitcoin", quantity: 0.42, price: 67108.2 },
    { source: "binance", code: "USDT", name: "Tether", quantity: 9210, price: 1 },
    { source: "binance", code: "BNB", name: "BNB", quantity: 0.0014, price: 589.17 },
    { source: "okx", code: "SOL", name: "Solana", quantity: 123, price: 151.61 },
    { source: "okx", code: "USDT", name: "Tether", quantity: 4210, price: 1 },
    { source: "wallet", code: "ETH", name: "Ethereum", quantity: 4.25, price: 2989.4 },
  ].map((row, id) => ({
    ...row, id, source: sources.find((source) => source.id === row.source),
  }));
  const dates = Array.from({ length: 92 }, (_, index) =>
    new Date(Date.UTC(2026, 7, index + 1)).toISOString().slice(0, 10),
  );
  const last = dates.length - 1;
  const transfers = [
    ["2026-08-12", "broker", 3500],
    ["2026-08-19", "manual", 12000],
    ["2026-09-04", "binance", 2200],
    ["2026-09-14", "broker", -1400],
    ["2026-09-21", "okx", 1250],
    ["2026-10-08", "broker", 2800],
    ["2026-10-14", "manual", 18000],
    ["2026-10-21", "binance", -1800],
    ["2026-10-27", "okx", 1250],
  ].map(([date, source, value]) => ({
    day: dates.indexOf(date), source, value,
    book: sources.find((item) => item.id === source).book,
    kind: value > 0 ? "入金" : "出金",
  }));
  const sum = (rows, get) => rows.reduce((total, row) => total + get(row), 0);
  const convert = (amount, book, currency) => amount / rates[books[book].currency] * rates[currency];
  const nativeBalance = (rows) => sum(rows, (row) => row.amount);
  const value = (rows, currency) => sum(rows, (row) => convert(row.amount, row.source.book, currency));
  const matchesBook = (book, id) => book === "all" || book === id;

  // Price paths have a shared market component. A manual source is just a balance.
  const snapshots = dates.map((date, day) => positions.map((position) => {
    const { id, source, code } = position;
    const flow = sum(transfers.filter((entry) =>
      entry.source === source.id && entry.day <= day), (entry) => entry.value);
    const index = code === "BTC" ? 4 : id;
    const market =
      1 + day * 0.00125 + 0.022 * Math.sin(day * 0.39) +
      0.012 * Math.sin(day * 1.13) + 0.008 * Math.cos(day * 2.41);
    const factor = market + (source.book === "crypto" ? 0.06 : 0.021) *
      Math.sin(day * 0.52 + index) + 0.011 * Math.cos(day * 1.83 + index);
    if (position.balance) {
      return { ...position, amount: Math.round(position.balance * factor * 100) / 100 + flow };
    }
    const cash = code === "USD" || code === "USDT";
    const quantity = position.quantity + (cash ? flow : 0);
    const price = cash ? 1 : Math.round(position.price * factor * 100) / 100;
    return { ...position, quantity, price, amount: Math.round(quantity * price * 100) / 100 };
  }));
  const balances = Object.fromEntries(Object.keys(books).map((book) => [
    book,
    snapshots.map((rows) => nativeBalance(rows.filter((row) => row.source.book === book))),
  ]));

  // Both boundaries are closing balances. Exclude flows on the opening day,
  // then weight later flows by the fraction of the period still invested.
  function period(book, start, end, currency) {
    const ids = Object.keys(books).filter((id) => matchesBook(book, id));
    const balance = (day) => sum(ids, (id) => convert(balances[id][day], id, currency));
    const events = transfers.filter((event) =>
      matchesBook(book, event.book) && event.day > start && event.day <= end);
    const converted = (event) => convert(event.value, event.book, currency);
    const opening = balance(start);
    const closing = balance(end);
    const flow = sum(events, converted);
    const profit = closing - opening - flow;
    const capital = opening + sum(events, (event) =>
      converted(event) * (end - event.day) / (end - start));
    return { opening, closing, flow, profit, ratio: 100 * profit / capital, events };
  }

  const records = [...transfers];
  for (const [book, values] of Object.entries(balances)) {
    records.push({ day: 0, book, value: values[0], kind: "期初本金" });
    values.forEach((value, day) => records.push({ day, book, value, kind: "历史估值" }));
  }
  records.sort((a, b) => b.day - a.day);

  const benchmarks = [
    { id: "spx", label: "标普 500", drift: 0.11, swing: 1.8, phase: 0.2 },
    { id: "ndx", label: "纳斯达克 100", drift: 0.19, swing: 3, phase: 0.6 },
  ].map(({ id, label, drift, swing, phase }) => {
    let close = 100;
    const closes = new Map(
      dates.map((date, index) => {
        const shanghaiWeekday = new Date(date).getUTCDay();
        if (shanghaiWeekday >= 2) {
          close =
            100 +
            index * drift +
            swing *
              (Math.sin(index * 0.22 + phase) +
                0.4 * Math.sin(index * 1.14 + phase));
        }
        return [date, close];
      }),
    );
    return { id, label, closes };
  });
  return {
    rates, books, sources, dates, last, snapshots, records, benchmarks,
    convert, value, matchesBook, period,
  };
})();
