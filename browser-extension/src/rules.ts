const ruleId = 1;
const networkRules = chrome.declarativeNetRequest;

export function parseSites(input: string): string[] {
  const sites = input.split(/\s+/).filter(Boolean).map((entry) => {
    const value = /^https?:\/\//i.test(entry) ? entry : `https://${entry}`;
    try {
      const url = new URL(value);
      const domain = url.hostname.replace(/\.$/, "");
      if (/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain)
        && domain.length <= 253 && !url.username && !url.password && !entry.includes("\\") && !entry.includes(",")) {
        return domain;
      }
    } catch {
      // Report invalid URLs and invalid domains with the same message.
    }
      throw new Error(`Enter a valid website for “${entry}”.`);
  });
  return [...new Set(sites)];
}

export async function getSites(): Promise<string[]> {
  const rules = await networkRules.getDynamicRules();
  return rules.find((rule) => rule.id === ruleId)?.condition.requestDomains ?? [];
}

export async function saveSites(sites: string[]): Promise<void> {
  await networkRules.updateDynamicRules({
    removeRuleIds: [ruleId, 2],
    addRules: sites.length ? [{
      id: ruleId,
      action: {
        type: chrome.declarativeNetRequest.RuleActionType.REDIRECT,
        redirect: { extensionPath: "/blocked.html" },
      },
      condition: {
        requestDomains: sites,
        resourceTypes: [chrome.declarativeNetRequest.ResourceType.MAIN_FRAME],
        requestMethods: [chrome.declarativeNetRequest.RequestMethod.GET],
      },
    }, {
      id: 2,
      action: { type: chrome.declarativeNetRequest.RuleActionType.BLOCK },
      condition: {
        requestDomains: sites,
        resourceTypes: [chrome.declarativeNetRequest.ResourceType.MAIN_FRAME],
        excludedRequestMethods: [chrome.declarativeNetRequest.RequestMethod.GET],
      },
    }] : [],
  });
}
