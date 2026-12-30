/** Current terms version. A saved acceptance must match this string. */
export const TERMS_VERSION = '1';

export const TERMS_TITLE = 'NodeStudio Terms of Use';

export const TERMS_INTRO =
  'These terms apply to the NodeStudio desktop app, the related files on this computer, and the optional account features that talk to the NodeStudio service. NodeStudio is offered by NodeGeeks. Aaron Russell and other contributors also work on it.';

export const TERMS_AGREE_LINE =
  'By using NodeStudio, you agree to these terms. If you do not agree, do not use the software.';

export const TERMS_SECTIONS: ReadonlyArray<{ heading: string; paragraphs: readonly string[] }> = [
  {
    heading: '1. The software is provided as-is',
    paragraphs: [
      'NodeStudio is provided as-is, with no warranty. NodeGeeks, Aaron Russell, and other contributors do not promise that the software is accurate, complete, safe for a particular machine, or fit for a particular job. Slice previews, time estimates, generated paths, exported files, printer connections, and Meshy suggestions can be wrong.',
      'To the extent the law allows, NodeGeeks, Aaron Russell, and other contributors disclaim all warranties, express or implied, including merchantability, fitness for a particular purpose, and non-infringement.',
      'Some places do not allow a full warranty disclaimer. In those places, this section applies only as far as the law allows. It does not take away rights that the law says cannot be waived.',
    ],
  },
  {
    heading: '2. Limit of liability',
    paragraphs: [
      'To the extent the law allows, NodeGeeks, Aaron Russell, and other contributors are not liable for injury, property damage, lost work, lost data, failed prints, failed mill or laser jobs, fire, fumes, machine damage, or other loss that comes from using NodeStudio, following its output, or using a machine with that output.',
      'To the extent the law allows, they are not liable for indirect, incidental, special, or consequential damages.',
      'Some places do not allow these limits. In those places, liability is limited only as far as the law allows. These terms do not say that you can never bring a claim.',
    ],
  },
  {
    heading: '3. You follow the law',
    paragraphs: [
      'You are responsible for following local, state, and federal law when you use NodeStudio and when you run a printer, mill, or laser. That includes rules about the parts you make, the materials you use, workplace or home safety, waste, and any license or permit your machine or your work needs.',
      'NodeStudio does not check whether a design, a material, or a machine setting is legal where you are.',
    ],
  },
  {
    heading: '4. You are responsible for safe machine use',
    paragraphs: [
      'You are responsible for safe use of filament printers, resin printers, CNC mills, and lasers. That includes the materials you choose, ventilation, and machine setup. Read the machine maker’s instructions. Use the guards, enclosure, and protective gear that machine needs. Do not leave a running machine unattended unless the maker says that is safe.',
      'NodeStudio writes files and can send some print jobs. It does not make a machine safe, and it does not replace the machine maker’s setup steps.',
      'Filament printers. A filament printer heats a nozzle and often a bed. Filament can give off fumes. Some filaments need extra ventilation. Keep the machine on a stable surface, keep flammable material away from the hot parts, and follow the printer maker’s temperature and material limits. Filament wall, nozzle, and support settings in NodeStudio are for filament jobs only.',
      'Resin printers. A resin printer uses liquid resin and ultraviolet light. Uncured resin can irritate skin and eyes. Wear the gloves and eye protection the resin maker asks for. Work in a ventilated space. Follow the resin maker’s handling, wash, and cure steps. Dispose of resin waste as local rules require. Resin has no nozzle. Resin layer, exposure, hollow, drain, and support settings in NodeStudio are for resin jobs only. Do not treat filament nozzle rules as resin rules.',
      'CNC mills. A mill uses a spinning tool. Chips, broken tools, loose work, and a wrong feed or depth can cause injury or machine damage. Clamp the work. Wear eye and hearing protection. Set the tool, feed, plunge, and cut depth for that machine and that material. Stay clear of the moving tool.',
      'Lasers. A laser can burn material, start a fire, and give off fumes. Use only materials the laser maker allows. Do not cut or engrave unknown plastic, PVC, or other materials the maker forbids. Keep the enclosure closed if the machine has one. Vent fumes. Keep a fire watch. Never look into the beam.',
    ],
  },
  {
    heading: '5. Meshy is not professional advice',
    paragraphs: [
      'Meshy is the design assistant in NodeStudio. Meshy suggestions, generated models, and generated graphs are not professional advice. They are not engineering, legal, medical, or safety advice. Check every suggestion against the machine, the material, and the job before you print, mill, or cut.',
      'Meshy can be wrong. A model that looks finished on the bed can still fail, break, or be unsafe on the real machine.',
    ],
  },
  {
    heading: '6. Your files and your machines',
    paragraphs: [
      'You are responsible for the models you open, the files you export, and the jobs you start. Connecting a printer is optional. A refused start, a lost connection, or a camera that does not answer does not make NodeGeeks, Aaron Russell, or other contributors responsible for the machine.',
      'Saved profiles, custom machines, and a tall gantry are settings you choose. You are responsible for checking that those settings match the real machine.',
    ],
  },
  {
    heading: '7. Changes',
    paragraphs: [
      'These terms can change. The terms version is shown with the text. If the version changes, NodeStudio asks you to agree again before you use the software.',
    ],
  },
  {
    heading: '8. Contact',
    paragraphs: ['Questions about these terms go to NodeGeeks.'],
  },
];

export const GROK_DISCLAIMER =
  'Most of NodeStudio was developed with Grok. Grok helped write and revise the application. NodeGeeks, Aaron Russell, and other contributors remain responsible for what they publish. Grok output can be wrong. The as-is terms and the safety duties above still apply.';

export const ACCEPTANCE_TITLE = 'Before you use NodeStudio';

export const ACCEPTANCE_BODY =
  'NodeStudio is provided as-is, with no warranty. You are responsible for following local, state, and federal law, and for safe use of filament printers, resin printers, CNC mills, and lasers, including materials, ventilation, and machine setup. Meshy suggestions are not professional advice.';

export const ACCEPTANCE_PROMPT =
  'Please read the terms of use and the disclaimer. You must agree before you can use the software.';

export const ACCEPTANCE_CHECKBOX = 'I have read and agree to the NodeStudio terms of use and disclaimer.';

export function termsAreCurrent(acceptedVersion: string | null): boolean {
  return acceptedVersion === TERMS_VERSION;
}

export function termsPlainText(): string {
  const sections = TERMS_SECTIONS.map((section) => `${section.heading}\n\n${section.paragraphs.join('\n\n')}`).join(
    '\n\n',
  );
  return `${TERMS_TITLE}\n\nTerms version ${TERMS_VERSION}\n\n${TERMS_INTRO}\n\n${TERMS_AGREE_LINE}\n\n${sections}\n\nDisclaimer\n\n${GROK_DISCLAIMER}\n`;
}
