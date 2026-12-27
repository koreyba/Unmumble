import { getTourResult, putTourResult } from "../tour-result";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return getTourResult(request, "trainer_tour");
}

export function PUT(request: Request) {
  return putTourResult(request, "trainer_tour");
}
