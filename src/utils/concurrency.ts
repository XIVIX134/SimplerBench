export function createPool(limit: number) {
  let active = 0;
  const queue: (() => void)[] = [];

  const next = () => {
    active--;
    const fn = queue.shift();
    if (fn) fn();
  };

  async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active >= limit) {
      await new Promise<void>((resolve) => queue.push(resolve));
    }
    active++;
    try {
      const res = await task();
      return res;
    } finally {
      next();
    }
  }

  return { run };
}
