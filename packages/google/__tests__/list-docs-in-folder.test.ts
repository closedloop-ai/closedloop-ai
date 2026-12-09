import { beforeEach, describe, expect, it, vi } from "vitest";

const GOOGLE_DOCS_MIME_TYPE = "application/vnd.google-apps.document";

const { mockFilesList, mockDrive } = vi.hoisted(() => {
  const filesList = vi.fn();
  return {
    mockFilesList: filesList,
    mockDrive: vi.fn(() => ({ files: { list: filesList } })),
  };
});

vi.mock("server-only", () => ({}));

vi.mock("googleapis", () => ({
  google: { drive: mockDrive },
}));

vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { listDocsInFolder } from "../index";

const FOLDER_ID = "folder-1";
const ACCESS_TOKEN = "access-token-1";

function makeFiles(count: number) {
  return Array.from({ length: count }, (_unused, index) => ({
    id: `doc-${index}`,
    name: `Doc ${index}`,
    mimeType: GOOGLE_DOCS_MIME_TYPE,
  }));
}

describe("listDocsInFolder", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("asks for a single 100-item page", async () => {
    mockFilesList.mockResolvedValue({ data: { files: makeFiles(2) } });

    await listDocsInFolder(FOLDER_ID, ACCESS_TOKEN);

    expect(mockFilesList).toHaveBeenCalledTimes(1);
    expect(mockFilesList.mock.calls[0]?.[0]).toMatchObject({ pageSize: 100 });
  });

  it("stops at the first page even when Drive reports more are available", async () => {
    mockFilesList.mockResolvedValue({
      data: { files: makeFiles(100), nextPageToken: "page-2" },
    });

    const docs = await listDocsInFolder(FOLDER_ID, ACCESS_TOKEN);

    expect(mockFilesList).toHaveBeenCalledTimes(1);
    expect(docs).toHaveLength(100);
  });

  it("authenticates the Drive v3 client with the caller's access token", async () => {
    mockFilesList.mockResolvedValue({ data: { files: [] } });

    await listDocsInFolder(FOLDER_ID, ACCESS_TOKEN);

    expect(mockDrive).toHaveBeenCalledWith({
      version: "v3",
      auth: ACCESS_TOKEN,
    });
  });

  it("asks Drive for only the three fields it maps", async () => {
    mockFilesList.mockResolvedValue({ data: { files: [] } });

    await listDocsInFolder(FOLDER_ID, ACCESS_TOKEN);

    expect(mockFilesList.mock.calls[0]?.[0]).toMatchObject({
      fields: "files(id, name, mimeType)",
    });
  });

  it("maps each Drive file onto id, name and mimeType and drops the rest", async () => {
    mockFilesList.mockResolvedValue({
      data: {
        files: [
          {
            id: "doc-a",
            name: "Doc A",
            mimeType: GOOGLE_DOCS_MIME_TYPE,
            webViewLink: "https://docs.example.test/a",
          },
        ],
      },
    });

    await expect(listDocsInFolder(FOLDER_ID, ACCESS_TOKEN)).resolves.toEqual([
      { id: "doc-a", name: "Doc A", mimeType: GOOGLE_DOCS_MIME_TYPE },
    ]);
  });

  it("scopes the query to non-trashed Google Docs in the requested folder", async () => {
    mockFilesList.mockResolvedValue({ data: { files: [] } });

    await listDocsInFolder(FOLDER_ID, ACCESS_TOKEN);

    const query = mockFilesList.mock.calls[0]?.[0]?.q as string;
    expect(query).toContain(`'${FOLDER_ID}' in parents`);
    expect(query).toContain(`mimeType='${GOOGLE_DOCS_MIME_TYPE}'`);
    expect(query).toContain("trashed=false");
  });

  it("returns an empty list when Drive omits the files array", async () => {
    mockFilesList.mockResolvedValue({ data: {} });

    await expect(listDocsInFolder(FOLDER_ID, ACCESS_TOKEN)).resolves.toEqual(
      []
    );
  });

  it("rethrows so the caller can classify the failure", async () => {
    mockFilesList.mockRejectedValue(new Error("Request failed with 403"));

    await expect(
      listDocsInFolder(FOLDER_ID, ACCESS_TOKEN)
    ).rejects.toThrowError("Request failed with 403");
  });
});
