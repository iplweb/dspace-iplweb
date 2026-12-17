// dspace-iplweb: the versions the footer names, "DSpace software 10.2" and
// "dspace-iplweb 0.5.2": the configuration's footerVersions, written at
// container start by apply-site.js from the image's versions (empty with
// CREDIT_VERSIONS=0). Used by the footer and by "Insert the standard bar".

export interface FooterVersions {
  /** the DSpace release, e.g. "10.2" */
  dspace?: string;
  /** the dspace-iplweb release, e.g. "0.5.2" */
  dspaceIplweb?: string;
}

export function footerVersions(config: unknown): FooterVersions {
  const versions = (config as { footerVersions?: FooterVersions } | undefined)?.footerVersions;
  return {
    dspace: typeof versions?.dspace === 'string' ? versions.dspace : '',
    dspaceIplweb: typeof versions?.dspaceIplweb === 'string' ? versions.dspaceIplweb : '',
  };
}
