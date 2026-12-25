/** The quota dialog may render its account cards after the navigation completes. */
export function locateResetCardAccount(accountId: string): () => void {
  const selector = `[data-reset-card-accounts~="${CSS.escape(accountId)}"]`;
  const locate = () => {
    const card = document.querySelector(selector);
    if (!card) return false;
    card.scrollIntoView({ block: "center" });
    observer.disconnect();
    return true;
  };
  const observer = new MutationObserver(locate);
  if (!locate()) {
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributeFilter: ["data-reset-card-accounts"],
    });
  }
  return () => observer.disconnect();
}
