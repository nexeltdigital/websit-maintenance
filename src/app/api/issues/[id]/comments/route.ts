import { prisma } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handleApiError, ok, readJson, clientIp } from "@/lib/api";
import { commentSchema } from "@/lib/validation";
import { audit } from "@/lib/audit";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    const user = await requireUser("DEVELOPER");
    const { id } = await params;
    const body = commentSchema.parse(await readJson(request));

    const issue = await prisma.issue.findUnique({ where: { id }, select: { id: true, title: true } });
    if (!issue) throw new HttpError(404, "Issue not found", "not_found");

    const comment = await prisma.issueComment.create({
      data: { issueId: id, userId: user.id, body: body.body },
      include: { user: { select: { id: true, name: true, role: true } } },
    });
    await prisma.issueEvent.create({
      data: { issueId: id, userId: user.id, type: "COMMENT", message: "Comment added." },
    });

    await audit({
      userId: user.id,
      action: "issue.commented",
      entity: "Issue",
      entityId: id,
      meta: { title: issue.title },
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    return ok({ comment }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
