// The six delivery cities use the same time zone regardless of the visitor's device.
export function mealSuggestion(now = new Date()) {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(now),
  );
  if (hour >= 5 && hour < 11)
    return ["Breakfast pick", "A light South Indian breakfast"];
  if (hour >= 11 && hour < 16)
    return ["Lunch pick", "A vegetarian lunch in 30 minutes"];
  if (hour >= 16 && hour < 19) return ["Evening snack", "A street food snack"];
  if (hour >= 19 && hour < 23) return ["Dinner pick", "A mild dinner"];
  return ["Late-night pick", "A light snack in 30 minutes"];
}
