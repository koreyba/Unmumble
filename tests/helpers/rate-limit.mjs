export function limiter(success = true) {
  const keys = [];
  return {
    keys,
    binding: {
      async limit({ key }) {
        keys.push(key);
        return { success };
      },
    },
  };
}
