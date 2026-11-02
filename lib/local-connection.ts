// A page-memory capability only. Never cookies, storage, URLs or cloud state.
let token = '';
export const localToken = () => token;
export const setLocalToken = (value: string) => {
  token = value;
};
