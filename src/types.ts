export type SlackResponse = {
  response_type?: "ephemeral" | "in_channel";
  text: string;
  blocks?: any[];
};
