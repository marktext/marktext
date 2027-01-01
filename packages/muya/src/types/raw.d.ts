// Files imported as text (`?raw`), such as a JSON table parsed at run time.
declare module '*.json?raw' {
    const text: string;
    export default text;
}
