import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPut } from "./http";
import {
  isAdmin,
  useSessionQueryIdentity,
  useSystemAccess,
} from "../system-access";
import {
  parseRegionProfile,
  parseRegionFlags,
  parseRegionProfileOverview,
  type RegionFeatureKey,
} from "../region-profile";
export function useRegionProfileOverview() {
  const identity = useSessionQueryIdentity(),
    role = useSystemAccess((s) => s.role),
    account = useSystemAccess((s) => s.session.accountId);
  return useQuery({
    queryKey: ["region-profile-overview", ...identity],
    enabled: account !== null && isAdmin(role),
    retry: false,
    queryFn: async ({ signal }) =>
      parseRegionProfileOverview(
        await apiGet<unknown>("/api/region-profile-overview", signal),
      ),
  });
}
export function useSaveRegionFeatures() {
  const client = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: async (input: {
      id: string;
      expected_revision: number;
      features: Partial<Record<RegionFeatureKey, boolean>>;
    }) => {
      const profile = parseRegionProfile(
        await apiPut<unknown>("/api/region-profile/features", {
          expected_profile_id: input.id,
          expected_revision: input.expected_revision,
          features: input.features,
        }),
      );
      if (
        profile.id !== input.id ||
        profile.revision !== input.expected_revision + 1 ||
        !Object.entries(input.features).every(
          ([key, value]) =>
            parseRegionFlags(profile.feature_flags)[key] === value,
        )
      )
        throw Error("Unconfirmed region revision");
      return profile;
    },
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: ["region-profile-overview"] });
      for (const key of [
        "region-profiles",
        "public-region-phone",
        "plaza-models",
        "plaza-model",
        "server-pricing",
        "admin-audit",
      ])
        void client.invalidateQueries({ queryKey: [key] });
    },
  });
}
