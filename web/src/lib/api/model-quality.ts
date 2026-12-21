import { useQuery } from "@tanstack/react-query";
import { apiGet } from "./http";
import { useSessionQueryIdentity } from "../system-access";
import { parseModelQuality } from "../model-quality";

export function useModelQuality(
  model: string,
  group: string,
  date: string,
  enabled = true,
) {
  const identity = useSessionQueryIdentity();
  return useQuery({
    queryKey: ["model-quality-day", identity, model, group, date],
    enabled: enabled && !!model && !!group && !!date,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: enabled ? 60000 : false,
    queryFn: async ({ signal }) =>
      parseModelQuality(
        await apiGet<unknown>(
          `/api/plaza/quality?${new URLSearchParams({ model, group, date })}`,
          signal,
        ),
        model,
        group,
        date,
      ),
  });
}
