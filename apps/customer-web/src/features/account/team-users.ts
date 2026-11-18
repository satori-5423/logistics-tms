export interface TeamUserForm {
  username: string;
  email: string;
  password: string;
  displayName: string;
  customerAdmin: boolean;
}

export interface TeamUserIssues {
  username: "required" | "invalid" | null;
  email: "required" | "invalid" | null;
  password: "required" | "tooShort" | null;
  displayName: "tooLong" | null;
}

export const EMPTY_TEAM_USER_FORM: TeamUserForm = {
  username: "",
  email: "",
  password: "",
  displayName: "",
  customerAdmin: false,
};

const USERNAME = /^[a-zA-Z0-9_.-]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function teamUserIssues(form: TeamUserForm): TeamUserIssues {
  const username = form.username.trim();
  const email = form.email.trim();
  return {
    username: !username ? "required" : USERNAME.test(username) && username.length >= 3 && username.length <= 32 ? null : "invalid",
    email: !email ? "required" : EMAIL.test(email) && email.length <= 200 ? null : "invalid",
    password: !form.password ? "required" : form.password.length < 8 ? "tooShort" : null,
    displayName: form.displayName.trim().length > 120 ? "tooLong" : null,
  };
}

export function teamUserIssuesValid(issues: TeamUserIssues): boolean {
  return Object.values(issues).every((issue) => issue === null);
}

export function teamUserCreateInput(form: TeamUserForm) {
  return {
    username: form.username.trim(),
    email: form.email.trim(),
    password: form.password,
    displayName: form.displayName.trim() || undefined,
    customerAdmin: form.customerAdmin,
  };
}
