import { replaceEqualDeep } from "@tanstack/react-query"

export const identical = (a: unknown, b: unknown) => replaceEqualDeep(a, b) === a
