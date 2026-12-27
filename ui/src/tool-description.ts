import { quotedToolLabel, toolLabel, visibleJson } from "./tool-labels";
import type { Review } from "./tool-summary";

export type ToolDescription = {
  request: Review;
  tool: string;
  target: string;
  detail: string;
  label: string;
  question: string;
  running: string;
  note: string;
  multiline?: boolean;
  // Passage searches include the file in Markdown and in expanded results.
  // Grep and Glob also show it in the collapsed summary.
  scope?: { path: string; inSummary: boolean };
};

// Format once for approval, history and Copy as Markdown. Keep the original
// request for decisions, grouping and explicit project file previews.
export function describeTool(request: Review, filenames: readonly string[]): ToolDescription {
  if (request.kind === "mcp") {
    const tool = toolLabel(request.server) + " · " + toolLabel(request.tool);
    const detail = "MCP server " + quotedToolLabel(request.server) + " · Tool " + quotedToolLabel(request.tool);
    return {
      request, tool, target: request.arguments, detail,
      label: "MCP tool approval", question: "Allow this MCP tool call?", running: "Calling MCP tool…",
      note: detail + ". These arguments go to the server. The result goes to the model. This call may change external data.",
    };
  }
  if (request.kind === "review") {
    const limit = request.timeoutMs % 1000 === 0
      ? (request.timeoutMs / 1000).toString() + " s" : request.timeoutMs.toString() + " ms";
    const detail = "Working directory " + toolLabel(request.directory) + " · Time limit " + limit;
    let note = "Shell · In-memory files only · " + detail;
    if (request.automatic) note += " · Allowed for this turn";
    for (const filename of filenames) note += " · File copy " + toolLabel("/" + filename);
    if (filenames.length) note += ". Shell can read all these copies and share command output with the model.";
    return {
      request, tool: "Shell", target: request.command, detail, note,
      label: request.automatic ? "Running command" : "Command approval",
      question: "Allow Runvil to run this command?", running: "Running command…",
    };
  }

  const path = toolLabel(request.path);
  if (request.kind === "passages") {
    const { project } = request;
    const tool = project !== null ? "SearchProjectFile" : "SearchAttachment";
    const detail = (project !== null ? "Project " + project : "In-memory file only") + " · " + path;
    const action = project !== null
      ? "Runvil will read this file and rank passages by keyword."
      : "Runvil will rank passages by keyword in this copy.";
    return {
      request, tool, target: request.query, detail, scope: { path, inSummary: false },
      label: "Passage search approval", question: "Allow Runvil to find relevant passages?", running: "Searching file contents…",
      note: tool + " · " + detail + ". " + action
        + " Up to 3 passages of 900 characters each, including surrounding text, will be sent to the model.",
    };
  }
  if (request.kind === "grep") {
    const origin = request.project === null ? "In-memory file only" : "Project " + request.project;
    const detail = [origin, path, ...request.options].join(" · ");
    // Keep line endings distinct from literal escapes, even in a one-line summary.
    const multiline = request.options.includes("multiline=true");
    const target = multiline ? JSON.stringify(request.pattern) : request.pattern;
    const filtered = request.options.some(option => /^(?:glob|type)=".+"$/u.test(option));
    const action = filtered
      ? "File filters require a folder. Runvil searches only files that match every filter, including those in subfolders or ignored by Git."
      : "Searches this path, including subfolders and ignored files.";
    const sharing = request.project === null
      ? "Only this temporary file will be searched. Results sent to the model can include matching lines and surrounding text."
      : action + " Results sent to the model can include file paths, matching lines and surrounding text.";
    return {
      request, tool: "Grep", target, detail, multiline, scope: { path, inSummary: true },
      label: "Content search approval", question: "Allow Runvil to search file contents?", running: "Searching file contents…",
      note: "Grep · " + detail + ". " + sharing,
    };
  }
  if (request.kind === "glob") {
    const detail = "Project " + request.project + " · " + path + " · Include subfolders";
    return {
      request, tool: "Glob", target: request.pattern, detail, scope: { path, inSummary: true },
      label: "File search approval", question: "Allow Runvil to search file names?", running: "Searching files…",
      note: "Glob · " + detail + ". Matching file paths will be sent to the model.",
    };
  }
  if (request.kind === "listDir") {
    // A comma can belong to one literal pattern. Keep the array intact in both views.
    const filters = request.ignore.length ? " · Exclude " + visibleJson(request.ignore) : "";
    const detail = "Project " + request.project + " · Include subfolders" + filters;
    return {
      request, tool: "ListDir", target: path, detail,
      label: "Directory listing approval", question: "Allow Runvil to list this directory?", running: "Listing files…",
      note: "ListDir · " + detail + ". File and folder names will be sent to the model.",
    };
  }

  const range = [];
  if (request.project !== null) range.push("Project " + request.project, "Read-only");
  if (request.offset !== null) range.push("Offset " + request.offset.toString());
  if (request.limit !== null) range.push("Limit " + request.limit.toString());
  if (request.offset === null && request.limit === null) range.push("Whole file");
  if (request.automatic) range.push("Allowed for this turn");
  const detail = range.join(" · ");
  return {
    request, tool: "Read", target: path, detail,
    label: request.automatic ? "Reading file" : "File read approval",
    question: "Allow Runvil to read this file?", running: "Reading file…",
    note: request.project === null
      ? "Read · In-memory files only · " + detail + ". The requested text will be sent to the model."
      : "Read · " + detail + ". The result will be sent to the model.",
  };
}
