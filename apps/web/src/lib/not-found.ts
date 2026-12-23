import { notFound } from "next/navigation";
import { z } from "zod";
import { NotFoundError } from "@app/core";

/** Turns the repo's NotFoundError (unknown id or another tenant's) into Next's 404 page. */
export async function orNotFound<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (err) {
    if (err instanceof NotFoundError) notFound();
    throw err;
  }
}

/** A malformed id would reach Postgres as error 22P02 (generic 500); show the 404 page instead. */
export function notFoundUnlessUuid(id: string): void {
  if (!z.uuid().safeParse(id).success) notFound();
}
