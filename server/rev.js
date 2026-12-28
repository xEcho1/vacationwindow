// Changes with every write, so open pages only reload data when there is something new.
const boot = Date.now().toString(36);
let n = 0;
export const bump = () => { n++; };
export const rev = () => `${boot}-${n}`;
