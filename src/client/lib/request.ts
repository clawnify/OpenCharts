type ErrorBody = {
  error?: string | { issues?: { path?: (string | number)[]; message: string }[] };
};

export async function request<T>(
  url: string,
  options?: RequestInit,
): Promise<T> {
  const res = await fetch(url, options);
  const result: unknown = await res.json();
  if (!res.ok) {
    const error = (result as ErrorBody | null)?.error;
    if (typeof error === "string") throw new Error(error);
    // A request the API's schema refused: name the first field it objected to.
    const issue = error?.issues?.[0];
    throw new Error(
      issue
        ? `${(issue.path ?? []).join(".")}: ${issue.message}`
        : "Request failed. Please retry.",
    );
  }
  return result as T;
}

export const fmt = (n: number) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 8 });
